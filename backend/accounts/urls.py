from django.urls import path

from . import views

urlpatterns = [
    path("auth/register/", views.RegisterView.as_view()),
    path("auth/verify/", views.VerifyView.as_view()),
    path("auth/resend-code/", views.ResendCodeView.as_view()),
    path("auth/login/", views.LoginView.as_view()),
    path("auth/google/", views.GoogleLoginView.as_view()),
    path("auth/forgot-password/", views.ForgotPasswordView.as_view()),
    path("auth/reset-password/", views.ResetPasswordView.as_view()),
    path("auth/logout/", views.LogoutView.as_view()),
    path("me/", views.MeView.as_view()),
    path("me/push-token/", views.PushTokenView.as_view()),
    path("me/photos/", views.MyPhotosView.as_view()),
    path("me/photos/<int:pk>/", views.MyPhotoView.as_view()),
    path("me/blocked/", views.BlockedListView.as_view()),
    path("users/", views.UserListView.as_view()),
    path("users/<int:pk>/", views.UserDetailView.as_view()),
    path("users/<int:pk>/block/", views.BlockView.as_view()),
    path("users/<int:pk>/report/", views.ReportView.as_view()),
]
