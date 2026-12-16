import io

from unittest.mock import patch

from django.core import mail
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from PIL import Image
from rest_framework.test import APITestCase

from accounts.models import Block, User
from chat.models import Call, Conversation, Message


def png():
    buf = io.BytesIO()
    Image.new("RGB", (4, 4), "gray").save(buf, "PNG")
    return SimpleUploadedFile("a.png", buf.getvalue(), content_type="image/png")


@override_settings(
    MEDIA_ROOT="/tmp/spark-test-media",
)
class AppFlowTests(APITestCase):
    def setUp(self):
        cache.clear()  # forget login throttle counts between tests

    def register(self, email, password="secret-pass-1"):
        self.client.post("/api/auth/register/", {"email": email, "password": password})
        code = mail.outbox[-1].subject.split(": ")[1]
        res = self.client.post("/api/auth/verify/", {"email": email, "code": code})
        self.assertEqual(res.status_code, 200)
        return res.data["token"]

    def login_as(self, token):
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token}")

    def test_registration_needs_email_code_then_login_works(self):
        self.client.post("/api/auth/register/", {"email": "A@x.com", "password": "secret-pass-1"})
        res = self.client.post("/api/auth/login/", {"email": "a@x.com", "password": "secret-pass-1"})
        self.assertEqual(res.status_code, 403)  # not verified yet
        bad = self.client.post("/api/auth/verify/", {"email": "a@x.com", "code": "000000"})
        self.assertEqual(bad.status_code, 400)
        self.register("a@x.com")
        res = self.client.post("/api/auth/login/", {"email": "a@x.com", "password": "secret-pass-1"})
        self.assertEqual(res.status_code, 200)
        self.assertIn("token", res.data)

    def test_forgot_and_reset_password(self):
        self.register("a@x.com")
        self.client.post("/api/auth/forgot-password/", {"email": "a@x.com"})
        code = mail.outbox[-1].subject.split(": ")[1]
        res = self.client.post("/api/auth/reset-password/", {"email": "a@x.com", "code": code, "password": "brand-new-pass"})
        self.assertEqual(res.status_code, 200)
        res = self.client.post("/api/auth/login/", {"email": "a@x.com", "password": "brand-new-pass"})
        self.assertEqual(res.status_code, 200)
        # unknown emails get the same answer (no account leak)
        self.assertEqual(self.client.post("/api/auth/forgot-password/", {"email": "no@x.com"}).status_code, 200)

    def test_profile_album_and_user_list_filters(self):
        t1 = self.register("a@x.com")
        t2 = self.register("b@x.com")
        self.login_as(t2)
        self.client.patch("/api/me/", {"name": "Bella", "age": 25, "gender": "female", "notes": "secret"})
        self.assertEqual(self.client.post("/api/me/photos/", {"image": png()}, format="multipart").status_code, 201)
        self.login_as(t1)
        self.assertEqual(self.client.patch("/api/me/", {"age": 15}).status_code, 400)
        self.client.patch("/api/me/", {"name": "Adam", "age": 30, "gender": "male"})

        users = self.client.get("/api/users/").data
        self.assertEqual([u["name"] for u in users], ["Bella"])  # not myself
        self.assertNotIn("notes", users[0])
        self.assertNotIn("email", users[0])
        self.assertEqual(len(users[0]["photos"]), 1)
        self.assertEqual(len(self.client.get("/api/users/?gender=male").data), 0)
        self.assertEqual(len(self.client.get("/api/users/?min_age=20&max_age=26&online=1").data), 1)
        self.assertEqual(len(self.client.get("/api/users/?search=bel").data), 1)

    def test_chat_send_read_search_and_privacy(self):
        t1 = self.register("a@x.com")
        t2 = self.register("b@x.com")
        t3 = self.register("c@x.com")
        for t, name in ((t1, "Adam"), (t2, "Bella"), (t3, "Cara")):
            self.login_as(t)
            self.client.patch("/api/me/", {"name": name})
        b = User.objects.get(email="b@x.com")

        self.login_as(t1)
        chat = self.client.post("/api/conversations/", {"user_id": b.id}).data
        self.assertEqual(self.client.get("/api/conversations/").data, [])  # empty chats are hidden
        self.assertEqual(self.client.post("/api/conversations/", {"user_id": b.id}).data["id"], chat["id"])
        url = f"/api/conversations/{chat['id']}/messages/"
        self.assertEqual(self.client.post(url, {"text": "  "}).status_code, 400)
        self.client.post(url, {"text": "hello 😀"})
        self.client.post(url, {"image": png()}, format="multipart")
        self.client.post(url, {"audio": SimpleUploadedFile("v.m4a", b"123", content_type="audio/mp4")}, format="multipart")

        self.login_as(t2)
        row = self.client.get("/api/conversations/").data[0]
        self.assertEqual((row["unread"], row["last_message"], row["other"]["name"]), (3, "🎤 Voice message", "Adam"))
        self.assertEqual(self.client.get("/api/unread-count/").data["unread"], 3)
        res = self.client.get(url).data
        self.assertEqual(len(res["messages"]), 3)
        self.assertEqual(self.client.get("/api/unread-count/").data["unread"], 0)
        self.assertEqual(len(self.client.get(url + f"?after={res['messages'][1]['id']}").data["messages"]), 1)
        self.assertEqual(len(self.client.get("/api/conversations/?search=adam").data), 1)
        self.assertEqual(len(self.client.get("/api/conversations/?search=zzz").data), 0)

        self.login_as(t1)  # sender now sees the read receipt
        self.assertEqual(self.client.get(url).data["read_up_to"], res["messages"][-1]["id"])

        self.login_as(t3)  # a stranger cannot read or write
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.post(url, {"text": "hi"}).status_code, 404)

    def test_online_users_are_ranked_by_recent_chat_then_message_count(self):
        from datetime import timedelta
        from django.utils import timezone

        now = timezone.now()
        make = lambda name, seen: User.objects.create_user(email=f"{name}@x.com", password="secret-pass-1", name=name, is_verified=True, last_seen=seen)
        me = make("me", now)
        fresh = make("fresh", now - timedelta(seconds=5))  # never chatted, active a moment ago
        stranger = make("stranger", now - timedelta(seconds=60))  # never chatted, active a minute ago
        busy = make("busy", now)  # chatted a lot, but days ago
        quiet = make("quiet", now)  # chatted a little, but days ago
        latest = make("latest", now)  # chatted 1 hour ago (one message)
        earlier = make("earlier", now)  # chatted 5 hours ago (many messages)
        make("offline", now - timedelta(hours=3))  # offline: must not be listed
        blocked = make("blocked", now)
        Block.objects.create(blocker=me, blocked=blocked)

        def chat(other, count, ago):
            conversation = Conversation.between(me, other)
            for _ in range(count):
                Message.objects.create(conversation=conversation, sender=me, text="hi")
            Message.objects.filter(conversation=conversation).update(created_at=now - ago)

        chat(busy, 20, timedelta(days=3))
        chat(quiet, 2, timedelta(days=3))
        chat(latest, 1, timedelta(hours=1))
        chat(earlier, 9, timedelta(hours=5))

        self.client.force_authenticate(me)
        names = [u["name"] for u in self.client.get("/api/online-users/").data]
        self.assertEqual(names, ["latest", "earlier", "busy", "quiet", "fresh", "stranger"])

    @override_settings(LIVEKIT_URL="wss://x.livekit.cloud", LIVEKIT_API_KEY="key1", LIVEKIT_API_SECRET="secret1")
    def test_call_rings_can_be_accepted_or_declined_and_gets_a_livekit_token(self):
        import base64, hashlib, hmac, json
        from datetime import timedelta
        from django.utils import timezone

        make = lambda name: User.objects.create_user(email=f"{name}@x.com", password="secret-pass-1", name=name, is_verified=True)
        ann, bob, eve = make("ann"), make("bob"), make("eve")

        self.client.force_authenticate(ann)
        started = self.client.post("/api/calls/", {"user_id": bob.id, "video": True}).data
        self.assertEqual((started["status"], started["video"], started["url"]), ("ringing", True, "wss://x.livekit.cloud"))
        # The token is signed with the secret and only opens this call's room.
        header, payload, signature = started["token"].split(".")
        expected = base64.urlsafe_b64encode(hmac.new(b"secret1", f"{header}.{payload}".encode(), hashlib.sha256).digest()).rstrip(b"=").decode()
        self.assertEqual(signature, expected)
        claims = json.loads(base64.urlsafe_b64decode(payload + "=="))
        self.assertEqual((claims["iss"], claims["sub"], claims["video"]["room"]), ("key1", str(ann.id), f"call-{started['id']}"))

        self.client.force_authenticate(eve)  # a stranger sees and can do nothing
        self.assertEqual(self.client.get("/api/calls/incoming/").data, [])
        self.assertEqual(self.client.post(f"/api/calls/{started['id']}/", {"action": "accept"}).status_code, 404)

        self.client.force_authenticate(bob)
        ringing = self.client.get("/api/calls/incoming/").data
        self.assertEqual((len(ringing), ringing[0]["other"]["name"]), (1, "ann"))
        self.assertEqual(self.client.post(f"/api/calls/{started['id']}/", {"action": "accept"}).data["status"], "accepted")
        self.assertEqual(self.client.get("/api/calls/incoming/").data, [])  # no longer ringing

        self.client.force_authenticate(ann)
        self.assertEqual(self.client.post(f"/api/calls/{started['id']}/", {"action": "end"}).data["status"], "ended")
        # Ending again (e.g. from the other side) must not create a duplicate call message.
        self.client.force_authenticate(bob)
        self.assertEqual(self.client.post(f"/api/calls/{started['id']}/", {"action": "end"}).data["status"], "ended")

        # Declined, and unanswered calls become "missed".
        self.client.force_authenticate(ann)
        second = self.client.post("/api/calls/", {"user_id": bob.id}).data
        self.client.force_authenticate(bob)
        self.assertEqual(self.client.post(f"/api/calls/{second['id']}/", {"action": "decline"}).data["status"], "declined")
        self.client.force_authenticate(ann)
        third = self.client.post("/api/calls/", {"user_id": bob.id}).data
        Call.objects.filter(pk=third["id"]).update(created_at=timezone.now() - timedelta(minutes=2))
        self.assertEqual(self.client.get(f"/api/calls/{third['id']}/").data["status"], "missed")
        self.client.force_authenticate(bob)
        self.assertEqual(self.client.get("/api/calls/incoming/").data, [])
        self.assertEqual(self.client.post(f"/api/calls/{third['id']}/", {"action": "accept"}).status_code, 400)

        # All 3 finished calls were logged once each in the conversation between Ann and Bob.
        chat = Conversation.between(ann, bob)
        texts = list(chat.messages.values_list("text", flat=True))
        self.assertEqual(len(texts), 3)
        self.assertTrue(texts[0].startswith("📹 Video call · "))
        self.assertEqual(texts[1], "📞 Declined audio call")
        self.assertEqual(texts[2], "📞 Missed audio call")

        Block.objects.create(blocker=bob, blocked=ann)  # blocked people cannot call
        self.client.force_authenticate(ann)
        self.assertEqual(self.client.post("/api/calls/", {"user_id": bob.id}).status_code, 403)

    @override_settings(LIVEKIT_URL="", LIVEKIT_API_KEY="", LIVEKIT_API_SECRET="")
    def test_calls_say_so_when_livekit_is_not_set_up(self):
        a = User.objects.create_user(email="a@x.com", password="secret-pass-1", name="a", is_verified=True)
        b = User.objects.create_user(email="b@x.com", password="secret-pass-1", name="b", is_verified=True)
        self.client.force_authenticate(a)
        self.assertEqual(self.client.post("/api/calls/", {"user_id": b.id}).status_code, 503)

    def test_blocked_list_and_unblock(self):
        a = User.objects.create_user(email="a@x.com", password="secret-pass-1", name="Ann", is_verified=True)
        b = User.objects.create_user(email="b@x.com", password="secret-pass-1", name="Bob", is_verified=True)
        self.client.force_authenticate(a)
        self.assertEqual(self.client.get("/api/me/blocked/").data, [])
        self.client.post(f"/api/users/{b.id}/block/")
        self.assertEqual([u["name"] for u in self.client.get("/api/me/blocked/").data], ["Bob"])
        self.client.force_authenticate(b)  # the blocked person does not see Ann in any blocked list
        self.assertEqual(self.client.get("/api/me/blocked/").data, [])
        self.client.force_authenticate(a)
        self.client.delete(f"/api/users/{b.id}/block/")
        self.assertEqual(self.client.get("/api/me/blocked/").data, [])
        self.assertEqual(self.client.get(f"/api/users/{b.id}/").status_code, 200)

    def test_block_hides_both_ways_and_report_is_saved(self):
        t1, t2 = self.register("a@x.com"), self.register("b@x.com")
        for t, name in ((t1, "Adam"), (t2, "Bella")):
            self.login_as(t)
            self.client.patch("/api/me/", {"name": name})
        a, b = User.objects.get(email="a@x.com"), User.objects.get(email="b@x.com")

        self.login_as(t1)
        chat = self.client.post("/api/conversations/", {"user_id": b.id}).data
        self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "hi"})
        self.assertEqual(self.client.post(f"/api/users/{b.id}/report/", {"reason": ""}).status_code, 400)
        self.assertEqual(self.client.post(f"/api/users/{b.id}/report/", {"reason": "spam"}).status_code, 201)
        self.assertEqual(self.client.post(f"/api/users/{b.id}/block/").status_code, 204)

        self.assertEqual(self.client.get("/api/users/").data, [])
        self.assertEqual(self.client.get(f"/api/users/{b.id}/").status_code, 404)
        self.assertEqual(self.client.get("/api/conversations/").data, [])
        self.assertEqual(self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "x"}).status_code, 403)

        self.login_as(t2)  # the blocked person is cut off too
        self.assertEqual(self.client.get("/api/users/").data, [])
        self.assertEqual(self.client.get("/api/conversations/").data, [])
        self.assertEqual(self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "x"}).status_code, 403)

        self.login_as(t1)  # unblock restores everything
        self.client.delete(f"/api/users/{b.id}/block/")
        self.assertEqual(len(self.client.get("/api/users/").data), 1)

    def test_avatar_upload_and_replace(self):
        self.login_as(self.register("a@x.com"))
        res = self.client.patch("/api/me/", {"avatar": png()}, format="multipart")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(res.data["avatar"].endswith(".png"))
        res = self.client.patch("/api/me/", {"avatar": SimpleUploadedFile("p.jpg", png().read(), content_type="image/jpeg")}, format="multipart")
        self.assertEqual(res.status_code, 200, res.data)

    def test_google_sign_in_creates_verified_user_and_takes_over_unverified_signup(self):
        self.assertEqual(self.client.post("/api/auth/google/", {"id_token": "bad"}).status_code, 401)  # real check fails offline

        with patch("accounts.views.verify_google_token", return_value=None):
            self.assertEqual(self.client.post("/api/auth/google/", {"id_token": "x"}).status_code, 401)

        who = {"email": "new@gmail.com", "name": "New Person"}
        with patch("accounts.views.verify_google_token", return_value=who):
            res = self.client.post("/api/auth/google/", {"id_token": "ok"})
        self.assertEqual(res.status_code, 200)
        self.login_as(res.data["token"])
        me = self.client.get("/api/me/").data
        self.assertEqual((me["email"], me["name"]), ("new@gmail.com", "New Person"))

        # someone pre-registered this email with a password but never verified it
        self.client.credentials()
        self.client.post("/api/auth/register/", {"email": "squat@gmail.com", "password": "attacker-pass-1"})
        with patch("accounts.views.verify_google_token", return_value={"email": "squat@gmail.com", "name": "Owner"}):
            self.assertEqual(self.client.post("/api/auth/google/", {"id_token": "ok"}).status_code, 200)
        res = self.client.post("/api/auth/login/", {"email": "squat@gmail.com", "password": "attacker-pass-1"})
        self.assertEqual(res.status_code, 401)  # attacker's password no longer works

    def test_private_photos_are_hidden_from_others(self):
        t1, t2 = self.register("a@x.com"), self.register("b@x.com")
        self.login_as(t2)
        self.client.patch("/api/me/", {"name": "Bella"})
        public = self.client.post("/api/me/photos/", {"image": png()}, format="multipart").data
        private = self.client.post("/api/me/photos/", {"image": png(), "is_public": "false"}, format="multipart").data
        self.assertEqual((public["is_public"], private["is_public"]), (True, False))
        self.assertEqual(len(self.client.get("/api/me/").data["photos"]), 2)  # owner sees both

        self.login_as(t1)
        bella = self.client.get("/api/users/").data[0]
        self.assertEqual([p["id"] for p in bella["photos"]], [public["id"]])
        self.assertEqual(bella["private_photo_count"], 1)

        self.assertEqual(self.client.patch(f"/api/me/photos/{private['id']}/", {"is_public": True}, format="json").status_code, 404)  # not mine
        self.login_as(t2)  # owner makes it public, then it shows up
        self.assertEqual(self.client.patch(f"/api/me/photos/{private['id']}/", {"is_public": True}, format="json").status_code, 200)
        self.login_as(t1)
        self.assertEqual(len(self.client.get("/api/users/").data[0]["photos"]), 2)

    def test_files_can_live_in_the_database(self):
        from django.core.files.base import ContentFile

        from accounts.db_storage import DatabaseStorage

        storage = DatabaseStorage()
        name = storage.save("user/abc.png", ContentFile(b"fake-bytes"))
        self.assertTrue(storage.exists(name))
        self.assertEqual(storage.open(name).read(), b"fake-bytes")
        self.assertEqual(storage.url(name), "/media/user/abc.png")
        with override_settings(STORAGES={"default": {"BACKEND": "accounts.db_storage.DatabaseStorage"}, "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"}}):
            res = self.client.get("/media/user/abc.png")
            self.assertEqual((res.status_code, res.content, res["Content-Type"]), (200, b"fake-bytes", "image/png"))
            # Phones play voice messages with partial downloads ("Range" requests).
            res = self.client.get("/media/user/abc.png", HTTP_RANGE="bytes=5-")
            self.assertEqual((res.status_code, res.content, res["Content-Range"]), (206, b"bytes", "bytes 5-9/10"))
            res = self.client.get("/media/user/abc.png", HTTP_RANGE="bytes=-3")
            self.assertEqual((res.status_code, res.content), (206, b"tes"))
            self.assertEqual(self.client.get("/media/user/abc.png", HTTP_RANGE="bytes=50-").status_code, 416)
            self.assertEqual(self.client.get("/media/user/missing.png").status_code, 404)
        storage.delete(name)
        self.assertFalse(storage.exists(name))

    def test_uploaded_file_names_are_random(self):
        self.login_as(self.register("a@x.com"))
        url = self.client.patch("/api/me/", {"avatar": png()}, format="multipart").data["avatar"]
        self.assertNotIn("a.png", url)  # not the original file name

    def test_brevo_email_backend_sends_https_request(self):
        from django.core.mail import send_mail

        with override_settings(EMAIL_BACKEND="accounts.brevo_email.BrevoEmailBackend", BREVO_API_KEY="k", DEFAULT_FROM_EMAIL="Cgram <me@x.com>"):
            with patch("urllib.request.urlopen") as urlopen:
                send_mail("Your Cgram code: 123456", "body", None, ["to@x.com"])
        request = urlopen.call_args[0][0]
        self.assertEqual(request.full_url, "https://api.brevo.com/v3/smtp/email")
        self.assertIn(b"to@x.com", request.data)
        self.assertIn(b"me@x.com", request.data)

    def test_message_dedupe_delivery_and_pagination(self):
        t1, t2 = self.register("p1@x.com"), self.register("p2@x.com")
        for t, name in ((t1, "One"), (t2, "Two")):
            self.login_as(t)
            self.client.patch("/api/me/", {"name": name})
        u2 = User.objects.get(email="p2@x.com")

        self.login_as(t1)
        chat = self.client.post("/api/conversations/", {"user_id": u2.id}).data
        url = f"/api/conversations/{chat['id']}/messages/"
        # Duplicate client_id must return the same message without duplicating it.
        m1 = self.client.post(url, {"text": "first", "client_id": "cid-1"})
        m1_dup = self.client.post(url, {"text": "first", "client_id": "cid-1"})
        self.assertEqual(m1.status_code, 201)
        self.assertEqual(m1_dup.status_code, 200)
        self.assertEqual(m1.data["id"], m1_dup.data["id"])
        for i in range(2, 6):
            self.client.post(url, {"text": f"msg-{i}", "client_id": f"cid-{i}"})

        # Before recipient checks anything, status is "sent" (not delivered/read).
        self.assertEqual(self.client.get(url).data["delivered_up_to"], 0)
        self.assertEqual(self.client.get("/api/conversations/").data[0]["last_message_status"], "sent")

        # Recipient fetching chat list marks messages as delivered (not yet read).
        self.login_as(t2)
        self.client.get("/api/conversations/")
        self.login_as(t1)
        res = self.client.get(url).data
        self.assertGreater(res["delivered_up_to"], 0)
        self.assertEqual(res["read_up_to"], 0)
        self.assertEqual(self.client.get("/api/conversations/").data[0]["last_message_status"], "delivered")

        # Pagination: limit=2 returns latest 2 + has_more=True; ?before= loads older page.
        page1 = self.client.get(url + "?limit=2").data
        self.assertTrue(page1["has_more"])
        self.assertEqual([m["text"] for m in page1["messages"]], ["msg-4", "msg-5"])
        page2 = self.client.get(url + f"?before={page1['messages'][0]['id']}&limit=2").data
        self.assertTrue(page2["has_more"])
        self.assertEqual([m["text"] for m in page2["messages"]], ["msg-2", "msg-3"])
        page3 = self.client.get(url + f"?before={page2['messages'][0]['id']}&limit=2").data
        self.assertFalse(page3["has_more"])
        self.assertEqual([m["text"] for m in page3["messages"]], ["first"])

    def test_phase2_reply_edit_delete_react_star_pin_forward_typing_search(self):
        from datetime import timedelta
        from django.utils import timezone

        t1, t2, t3 = self.register("a2@x.com"), self.register("b2@x.com"), self.register("c2@x.com")
        for t, name in ((t1, "Ann"), (t2, "Bob"), (t3, "Cal")):
            self.login_as(t)
            self.client.patch("/api/me/", {"name": name})
        bob = User.objects.get(email="b2@x.com")
        cal = User.objects.get(email="c2@x.com")

        self.login_as(t1)
        chat12 = self.client.post("/api/conversations/", {"user_id": bob.id}).data
        chat13 = self.client.post("/api/conversations/", {"user_id": cal.id}).data
        url = f"/api/conversations/{chat12['id']}/messages/"

        m1 = self.client.post(url, {"text": "hello world"}).data
        m2 = self.client.post(url, {"text": "replying!", "reply_to": m1["id"]}).data
        self.assertEqual(m2["reply_preview"]["id"], m1["id"])
        self.assertEqual(m2["reply_preview"]["preview"], "hello world")

        # Edit within 15 min succeeds; older than 15 min fails.
        edited = self.client.patch(f"/api/messages/{m1['id']}/", {"text": "hello edited"}, format="json")
        self.assertEqual(edited.status_code, 200)
        self.assertIsNotNone(edited.data["edited_at"])
        Message.objects.filter(pk=m1["id"]).update(created_at=timezone.now() - timedelta(minutes=20))
        self.assertEqual(self.client.patch(f"/api/messages/{m1['id']}/", {"text": "too late"}, format="json").status_code, 400)

        # React, star, pin, search, forward.
        reacted = self.client.post(f"/api/messages/{m1['id']}/react/", {"emoji": "❤️"}, format="json").data
        self.assertEqual(reacted["reactions"], [{"emoji": "❤️", "count": 1, "mine": True}])
        starred = self.client.post(f"/api/messages/{m1['id']}/star/").data
        self.assertTrue(starred["is_starred"])
        self.assertEqual(len(self.client.get("/api/messages/starred/").data), 1)
        pinned = self.client.post(f"/api/messages/{m1['id']}/pin/").data
        self.assertIsNotNone(pinned["pinned_at"])
        self.assertEqual(len(self.client.get(url + "?search=edited").data["messages"]), 1)

        fwd = self.client.post("/api/messages/forward/", {"message_ids": [m1["id"]], "conversation_ids": [chat13["id"]]}, format="json")
        self.assertEqual((fwd.status_code, fwd.data["forwarded"]), (201, 1))

        # Typing indicator shows for the other participant.
        self.client.post(f"/api/conversations/{chat12['id']}/typing/", {"action": "typing"}, format="json")
        self.login_as(t2)
        self.assertEqual(self.client.get(url).data["typing_text"], "typing…")

        # Delete for me hides only for Bob; delete for everyone clears for both.
        self.assertEqual(self.client.delete(f"/api/messages/{m2['id']}/?scope=me").status_code, 204)
        self.assertNotIn(m2["id"], [m["id"] for m in self.client.get(url).data["messages"]])
        self.login_as(t1)
        self.assertIn(m2["id"], [m["id"] for m in self.client.get(url).data["messages"]])
        deleted = self.client.delete(f"/api/messages/{m2['id']}/?scope=everyone").data
        self.assertTrue(deleted["deleted_for_everyone"])
        self.assertEqual(deleted["text"], "")

    def test_phase3_chat_mute_pin_archive_and_suppresses_push(self):
        t1, t2 = self.register("n1@x.com"), self.register("n2@x.com")
        for t, name in ((t1, "Nia"), (t2, "Neo")):
            self.login_as(t)
            self.client.patch("/api/me/", {"name": name})
        neo = User.objects.get(email="n2@x.com")
        neo.push_token = "ExponentPushToken[test]"
        neo.save(update_fields=["push_token"])

        self.login_as(t1)
        chat = self.client.post("/api/conversations/", {"user_id": neo.id}).data
        self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "hi"})

        # Neo mutes the chat for 8 hours -> next message must not push.
        self.login_as(t2)
        pref = self.client.patch(f"/api/conversations/{chat['id']}/preferences/", {"mute": "8h", "pin": True}, format="json").data
        self.assertTrue(pref["is_muted"])
        self.assertTrue(pref["is_pinned"])

        self.login_as(t1)
        with patch("chat.views.notify") as mock_notify:
            self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "quiet"})
            mock_notify.assert_not_called()

        # Unmuting re-enables push.
        self.login_as(t2)
        pref2 = self.client.patch(f"/api/conversations/{chat['id']}/preferences/", {"mute": "off"}, format="json").data
        self.assertFalse(pref2["is_muted"])
        self.login_as(t1)
        with patch("chat.views.notify") as mock_notify:
            self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "loud"})
            mock_notify.assert_called_once()
            pushed_data = mock_notify.call_args.kwargs["data"]
            self.assertEqual([m["text"] for m in pushed_data["messages"]], ["hi", "quiet", "loud"])
            self.assertEqual(pushed_data["unread_count"], 3)

        # Inline reply from Neo marks Nia's incoming messages as read, and POST mute works too.
        self.login_as(t2)
        self.client.post(f"/api/conversations/{chat['id']}/messages/", {"text": "got it!"}, format="json")
        self.assertEqual(Message.objects.filter(conversation_id=chat["id"], sender__email="n1@x.com", read_at__isnull=True).count(), 0)
        muted_post = self.client.post(f"/api/conversations/{chat['id']}/preferences/", {"mute": "8h"}, format="json")
        self.assertEqual(muted_post.status_code, 200)
        self.assertTrue(muted_post.data["is_muted"])

        # Voice message stores audio_duration (seconds) and formats preview in m:ss.
        audio_file = SimpleUploadedFile("voice.m4a", b"fake-audio-bytes", content_type="audio/mp4")
        voice_res = self.client.post(
            f"/api/conversations/{chat['id']}/messages/",
            {"audio": audio_file, "audio_duration": "74"},
        )
        self.assertEqual(voice_res.status_code, 201)
        self.assertEqual(voice_res.data["audio_duration"], 74)
        self.assertEqual(Message.objects.get(pk=voice_res.data["id"]).preview(), "🎤 Voice message 1:14")
