from django.urls import path

from . import calls, views

urlpatterns = [
    path("conversations/", views.ConversationListView.as_view()),
    path("conversations/<int:pk>/messages/", views.MessageListView.as_view()),
    path("online-users/", views.OnlineUsersView.as_view()),
    path("calls/", calls.CallListView.as_view()),
    path("calls/incoming/", calls.IncomingCallView.as_view()),
    path("calls/<int:pk>/", calls.CallDetailView.as_view()),
    path("unread-count/", views.UnreadCountView.as_view()),
]
