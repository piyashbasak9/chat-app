from django.urls import path

from . import calls, views

urlpatterns = [
    path("conversations/", views.ConversationListView.as_view()),
    path("conversations/<int:pk>/messages/", views.MessageListView.as_view()),
    path("conversations/<int:pk>/typing/", views.TypingView.as_view()),
    path("conversations/<int:pk>/preferences/", views.ChatPreferenceView.as_view()),
    path("messages/<int:pk>/", views.MessageActionView.as_view()),
    path("messages/<int:pk>/react/", views.MessageReactView.as_view()),
    path("messages/<int:pk>/star/", views.MessageStarView.as_view()),
    path("messages/<int:pk>/pin/", views.MessagePinView.as_view()),
    path("messages/forward/", views.MessageForwardView.as_view()),
    path("messages/starred/", views.StarredMessagesView.as_view()),
    path("link-preview/", views.LinkPreviewView.as_view()),
    path("online-users/", views.OnlineUsersView.as_view()),
    path("calls/", calls.CallListView.as_view()),
    path("calls/incoming/", calls.IncomingCallView.as_view()),
    path("calls/<int:pk>/", calls.CallDetailView.as_view()),
    path("unread-count/", views.UnreadCountView.as_view()),
]
