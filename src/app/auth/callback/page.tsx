"use client";

import React, { useEffect, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { EmailOtpType } from "@supabase/supabase-js";
import { supabase, isSupabaseConfigured } from "@/services/supabaseClient";
import { useAuth } from "@/context/AuthContext";

function AuthCallbackHandler() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { refreshProfile } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("Completing authentication...");

  useEffect(() => {
    let active = true;

    async function handleCallback() {
      if (!isSupabaseConfigured || !supabase) {
        if (active) setError("Supabase authentication is not configured.");
        return;
      }

      const errorParam = searchParams?.get("error_description") || searchParams?.get("error");
      if (errorParam) {
        if (active) setError(errorParam);
        return;
      }

      const code = searchParams?.get("code");
      const tokenHash = searchParams?.get("token_hash");
      const type = searchParams?.get("type") as EmailOtpType | null;
      const next = searchParams?.get("next");

      try {
        if (code) {
          setStatus("Verifying security code...");
          const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(code);
          if (exchangeErr) throw exchangeErr;
        } else if (tokenHash && type) {
          setStatus("Verifying email token...");
          const { error: verifyErr } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type,
          });
          if (verifyErr) throw verifyErr;
        }

        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        if (sessionErr) throw sessionErr;

        if (type === "recovery" || next === "/reset-password") {
          router.replace("/reset-password");
          return;
        }

        if (sessionData.session?.user) {
          setStatus("Loading your CivicFix profile...");
          const profile = await refreshProfile(sessionData.session.user.id);
          const targetRole = profile?.role;
          if (next && next.startsWith("/")) {
            router.replace(next);
          } else if (targetRole === "MUNICIPAL_ADMIN") {
            router.replace("/admin");
          } else if (targetRole === "FIELD_WORKER") {
            router.replace("/field");
          } else {
            router.replace("/");
          }
          return;
        }

        if (active) {
          setError("Verification link is invalid or has expired. Please sign in or request a new link.");
        }
      } catch (err: any) {
        console.error("Auth callback error:", err);
        if (active) {
          setError(err.message || "Unable to verify authentication link.");
        }
      }
    }

    handleCallback();
    return () => {
      active = false;
    };
  }, [searchParams, router, refreshProfile]);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col justify-center py-12 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md bg-white py-8 px-6 shadow-sm border border-slate-200 sm:rounded-2xl text-center space-y-4">
        <Link href="/" className="inline-block font-extrabold text-3xl tracking-tight text-blue-600">
          CivicFix
        </Link>

        {error ? (
          <div className="space-y-4">
            <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl">
              {error}
            </div>
            <Link
              href="/login"
              className="inline-block w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-sm transition-colors"
            >
              Return to Sign In
            </Link>
          </div>
        ) : (
          <div className="py-4 space-y-3">
            <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-semibold text-slate-700">{status}</p>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center">
          <div className="w-12 h-12 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <AuthCallbackHandler />
    </Suspense>
  );
}
