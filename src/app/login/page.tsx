"use client";

import React, { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase, isSupabaseConfigured } from "@/services/supabaseClient";
import { useAuth } from "@/context/AuthContext";
import { UserRole } from "@/types/civic";

type AuthMode = "SIGN_IN" | "SIGN_UP" | "VERIFY_EMAIL" | "VERIFY_SUCCESS" | "FORGOT_PASSWORD";

function maskEmail(rawEmail: string): string {
  const [local, domain] = rawEmail.split("@");
  if (!local || !domain) return rawEmail;
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function getFriendlyAuthError(err: any): { message: string; isUnconfirmed: boolean; isDuplicate: boolean } {
  const raw = (err?.message || "").toLowerCase();
  const code = (err?.code || "").toLowerCase();

  if (raw.includes("email not confirmed") || code === "email_not_confirmed") {
    return {
      message: "Your email address has not been verified yet. Please enter your 6-digit verification code or resend the verification email.",
      isUnconfirmed: true,
      isDuplicate: false,
    };
  }

  if (raw.includes("invalid login credentials") || code === "invalid_credentials") {
    return {
      message: "Invalid email or password. Please check your credentials or use Forgot Password.",
      isUnconfirmed: false,
      isDuplicate: false,
    };
  }

  if (raw.includes("already registered") || raw.includes("user already exists") || code === "user_already_exists") {
    return {
      message: "An account with this email already exists. Please sign in or reset your password.",
      isUnconfirmed: false,
      isDuplicate: true,
    };
  }

  if (raw.includes("rate limit") || raw.includes("too many requests") || err?.status === 429) {
    return {
      message: "Too many email requests. Please wait a moment before trying again.",
      isUnconfirmed: false,
      isDuplicate: false,
    };
  }

  if (raw.includes("expired") || code === "otp_expired") {
    return {
      message: "This verification code has expired. Please request a new 6-digit code.",
      isUnconfirmed: false,
      isDuplicate: false,
    };
  }

  if (raw.includes("invalid") && (raw.includes("otp") || raw.includes("token"))) {
    return {
      message: "Invalid 6-digit verification code. Please double-check the code and try again.",
      isUnconfirmed: false,
      isDuplicate: false,
    };
  }

  return {
    message: err?.message || "An error occurred during authentication.",
    isUnconfirmed: false,
    isDuplicate: false,
  };
}

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectPath = searchParams?.get("redirect") || null;

  const { user, role, loading: authLoading, refreshProfile } = useAuth();

  const [mode, setMode] = useState<AuthMode>("SIGN_IN");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [pendingEmail, setPendingEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [resendCooldown, setResendCooldown] = useState(0);

  const [formLoading, setFormLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [unconfirmedEmail, setUnconfirmedEmail] = useState<string | null>(null);

  const routeByRole = React.useCallback(
    (targetRole: UserRole | null) => {
      if (redirectPath) {
        router.push(redirectPath);
      } else if (targetRole === "MUNICIPAL_ADMIN") {
        router.push("/admin");
      } else if (targetRole === "FIELD_WORKER") {
        router.push("/field");
      } else {
        router.push("/");
      }
    },
    [redirectPath, router]
  );

  // Redirect verified authenticated users away from /login
  useEffect(() => {
    if (!authLoading && user && user.email_confirmed_at && role && mode !== "VERIFY_SUCCESS") {
      routeByRole(role);
    }
  }, [user, role, authLoading, mode, routeByRole]);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setMessage(null);
    setUnconfirmedEmail(null);
  };

  const getCallbackUrl = (nextPath?: string) => {
    if (typeof window === "undefined") return undefined;
    const base = `${window.location.origin}/auth/callback`;
    return nextPath ? `${base}?next=${encodeURIComponent(nextPath)}` : base;
  };

  const handleSignInOrSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setUnconfirmedEmail(null);

    if (!isSupabaseConfigured || !supabase) {
      setError("Supabase authentication is not configured.");
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError("Please fill in all required fields.");
      return;
    }

    if (mode === "SIGN_UP" && !fullName.trim()) {
      setError("Full Name is required for registration.");
      return;
    }

    if (mode === "SIGN_UP" && password.length < 6) {
      setError("Password must be at least 6 characters long.");
      return;
    }

    setFormLoading(true);

    try {
      if (mode === "SIGN_UP") {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              full_name: fullName.trim(),
            },
            emailRedirectTo: getCallbackUrl(),
          },
        });

        if (signUpErr) throw signUpErr;

        // Supabase returns identities: [] when email is already registered & confirmed
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
          setError("An account with this email already exists. Please sign in or reset your password.");
          return;
        }

        if (data.session && data.user && data.user.email_confirmed_at) {
          setMessage("Account created successfully! Redirecting...");
          const updatedProfile = await refreshProfile(data.user.id);
          routeByRole(updatedProfile?.role || "CITIZEN");
          return;
        }

        // Email confirmation required: transition to dedicated OTP verification screen
        setPendingEmail(cleanEmail);
        setOtpCode("");
        setPassword("");
        setResendCooldown(60);
        setMode("VERIFY_EMAIL");
        setMessage("Verification email sent! Enter the 6-digit code from your inbox below.");
      } else {
        const { data, error: signInErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });

        if (signInErr) throw signInErr;

        if (!data.user?.email_confirmed_at) {
          await supabase.auth.signOut();
          setUnconfirmedEmail(cleanEmail);
          setError("Your email address is not verified yet. Please verify your email before signing in.");
          return;
        }

        if (data.session && data.user) {
          setMessage("Signed in successfully! Redirecting...");
          const updatedProfile = await refreshProfile(data.user.id);
          routeByRole(updatedProfile?.role || "CITIZEN");
        }
      }
    } catch (err: any) {
      console.error("Auth error:", err);
      const parsed = getFriendlyAuthError(err);
      setError(parsed.message);
      if (parsed.isUnconfirmed) {
        setUnconfirmedEmail(cleanEmail);
      }
    } finally {
      setFormLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!isSupabaseConfigured || !supabase) {
      setError("Supabase authentication is not configured.");
      return;
    }

    const cleanCode = otpCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setError("Please enter the valid 6-digit numeric verification code.");
      return;
    }

    setFormLoading(true);
    try {
      const { data, error: verifyErr } = await supabase.auth.verifyOtp({
        email: pendingEmail,
        token: cleanCode,
        type: "signup",
      });

      if (verifyErr) throw verifyErr;

      if (!data.session || !data.user) {
        throw new Error("Verification completed, but session could not be established. Please sign in.");
      }

      setMode("VERIFY_SUCCESS");
      setMessage("Your email has been verified! Redirecting to your CivicFix dashboard...");
      const updatedProfile = await refreshProfile(data.user.id);
      setTimeout(() => {
        routeByRole(updatedProfile?.role || "CITIZEN");
      }, 1200);
    } catch (err: any) {
      console.error("OTP verification error:", err);
      const parsed = getFriendlyAuthError(err);
      setError(parsed.message);
    } finally {
      setFormLoading(false);
    }
  };

  const handleResendVerification = async (targetEmail?: string) => {
    const emailToUse = (targetEmail || pendingEmail).trim().toLowerCase();
    if (!emailToUse || !isSupabaseConfigured || !supabase) return;

    setError(null);
    setMessage(null);
    setResendLoading(true);

    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: "signup",
        email: emailToUse,
        options: {
          emailRedirectTo: getCallbackUrl(),
        },
      });

      if (resendErr) throw resendErr;

      setPendingEmail(emailToUse);
      setResendCooldown(60);
      setMode("VERIFY_EMAIL");
      setMessage(`A fresh 6-digit verification email has been sent to ${maskEmail(emailToUse)}.`);
    } catch (err: any) {
      console.error("Resend verification error:", err);
      const parsed = getFriendlyAuthError(err);
      setError(parsed.message);
    } finally {
      setResendLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    if (!isSupabaseConfigured || !supabase) {
      setError("Supabase authentication is not configured.");
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError("Please enter your registered email address.");
      return;
    }

    setFormLoading(true);
    try {
      const { error: resetErr } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: getCallbackUrl("/reset-password"),
      });

      if (resetErr) throw resetErr;

      setMessage(
        `If an account exists for ${maskEmail(cleanEmail)}, a password reset link has been sent. Please check your inbox and spam folder.`
      );
    } catch (err: any) {
      console.error("Password reset request error:", err);
      const parsed = getFriendlyAuthError(err);
      setError(parsed.message);
    } finally {
      setFormLoading(false);
    }
  };

  const headerTitle =
    mode === "SIGN_IN"
      ? "Sign in to your account"
      : mode === "SIGN_UP"
      ? "Create a new Citizen account"
      : mode === "VERIFY_EMAIL"
      ? "Verify your email address"
      : mode === "VERIFY_SUCCESS"
      ? "Email verified"
      : "Reset your password";

  const headerSubtitle =
    mode === "SIGN_IN"
      ? "Access your reported issues, track field status, or access operational console"
      : mode === "SIGN_UP"
      ? "Join CivicFix to report civic infrastructure issues and track verified resolutions"
      : mode === "VERIFY_EMAIL"
      ? "Enter the 6-digit verification code sent to your email"
      : mode === "VERIFY_SUCCESS"
      ? "Your account is confirmed and active"
      : "We will send a secure password recovery link to your email";

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md text-center space-y-2">
        <Link href="/" className="inline-flex items-center space-x-2">
          <span className="font-extrabold text-3xl tracking-tight text-blue-600">CivicFix</span>
        </Link>
        <h2 className="text-xl font-bold text-slate-900 tracking-tight">{headerTitle}</h2>
        <p className="text-xs text-slate-500 px-4">{headerSubtitle}</p>
      </div>

      <div className="mt-8 sm:mx-auto sm:w-full sm:max-w-md">
        <div className="bg-white py-8 px-4 shadow-sm border border-slate-200 sm:rounded-2xl sm:px-10 space-y-6">
          {(mode === "SIGN_IN" || mode === "SIGN_UP") && (
            <div className="flex bg-slate-100 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => switchMode("SIGN_IN")}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  mode === "SIGN_IN" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode("SIGN_UP")}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  mode === "SIGN_UP" ? "bg-white text-blue-700 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Sign Up
              </button>
            </div>
          )}

          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl space-y-2">
              <p>{error}</p>
              {unconfirmedEmail && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingEmail(unconfirmedEmail);
                      setOtpCode("");
                      switchMode("VERIFY_EMAIL");
                    }}
                    className="px-2.5 py-1.5 bg-white border border-red-300 text-red-800 font-bold rounded-lg hover:bg-red-100 transition-colors"
                  >
                    Enter 6-Digit Code
                  </button>
                  <button
                    type="button"
                    disabled={resendLoading || resendCooldown > 0}
                    onClick={() => handleResendVerification(unconfirmedEmail)}
                    className="px-2.5 py-1.5 bg-blue-600 text-white font-bold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors"
                  >
                    {resendLoading
                      ? "Sending..."
                      : resendCooldown > 0
                      ? `Resend in ${resendCooldown}s`
                      : "Resend Verification Email"}
                  </button>
                </div>
              )}
            </div>
          )}

          {message && (
            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs rounded-xl">
              {message}
            </div>
          )}

          {(mode === "SIGN_IN" || mode === "SIGN_UP") && (
            <form onSubmit={handleSignInOrSignUp} className="space-y-4">
              {mode === "SIGN_UP" && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g. John Doe"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Email Address</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-slate-700">Password</label>
                  {mode === "SIGN_IN" && (
                    <button
                      type="button"
                      onClick={() => switchMode("FORGOT_PASSWORD")}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  required
                  minLength={6}
                />
                {mode === "SIGN_UP" && (
                  <p className="mt-1 text-[11px] text-slate-400">Minimum 6 characters</p>
                )}
              </div>

              <button
                type="submit"
                disabled={formLoading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors shadow-sm disabled:opacity-50 mt-2"
              >
                {formLoading
                  ? "Processing..."
                  : mode === "SIGN_IN"
                  ? "Sign In"
                  : "Create Citizen Account"}
              </button>
            </form>
          )}

          {mode === "VERIFY_EMAIL" && (
            <div className="space-y-5">
              <div className="p-3.5 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 space-y-1">
                <p className="font-semibold">
                  Verification sent to <span className="font-mono">{maskEmail(pendingEmail)}</span>
                </p>
                <p className="text-blue-700">
                  Check your inbox (and Spam/Promotions) for the 6-digit verification code.
                </p>
              </div>

              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    6-Digit Verification Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    className="w-full px-4 py-3 text-center tracking-[0.45em] font-mono text-lg font-bold rounded-xl border border-slate-300 text-slate-900 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={formLoading || otpCode.length !== 6}
                  className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors shadow-sm disabled:opacity-50"
                >
                  {formLoading ? "Verifying Code..." : "Verify Email & Continue"}
                </button>
              </form>

              <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={resendLoading || resendCooldown > 0}
                  onClick={() => handleResendVerification()}
                  className="font-semibold text-blue-600 hover:text-blue-800 disabled:text-slate-400"
                >
                  {resendLoading
                    ? "Sending..."
                    : resendCooldown > 0
                    ? `Resend email (${resendCooldown}s)`
                    : "Resend Verification Email"}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("SIGN_IN")}
                  className="font-semibold text-slate-500 hover:text-slate-800"
                >
                  Back to Sign In
                </button>
              </div>
            </div>
          )}

          {mode === "VERIFY_SUCCESS" && (
            <div className="py-4 text-center space-y-4">
              <div className="w-14 h-14 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto text-2xl font-bold">
                ✓
              </div>
              <p className="text-sm font-semibold text-slate-800">
                Email verified! Establishing your CivicFix session...
              </p>
            </div>
          )}

          {mode === "FORGOT_PASSWORD" && (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Registered Email Address</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-slate-900 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={formLoading}
                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors shadow-sm disabled:opacity-50"
              >
                {formLoading ? "Sending Reset Link..." : "Send Password Reset Link"}
              </button>

              <div className="text-center pt-1">
                <button
                  type="button"
                  onClick={() => switchMode("SIGN_IN")}
                  className="text-xs font-semibold text-blue-600 hover:text-blue-800"
                >
                  ← Back to Sign In
                </button>
              </div>
            </form>
          )}

          <div className="pt-4 border-t border-slate-100 text-center">
            <Link href="/" className="text-xs font-semibold text-slate-500 hover:text-blue-600">
              ← Return to CivicFix Home
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
