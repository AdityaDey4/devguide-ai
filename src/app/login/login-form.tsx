"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

export function LoginForm() {
  const params = useSearchParams();
  // Only allow same-site relative paths, never an external URL.
  const rawNext = params.get("next") ?? "/search";
  const next =
    rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "/search";
  const [error, setError] = useState<string | null>(
    params.get("error") ? "Sign-in failed. Please try again." : null,
  );

  async function signInWithGitHub() {
    setError(null);
    const { error } = await createClient().auth.signInWithOAuth({
      provider: "github",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
      },
    });
    if (error) setError(error.message);
  }

  return (
    <div className="flex flex-col gap-4">
      <Button type="button" size="lg" onClick={signInWithGitHub}>
        Sign in with GitHub
      </Button>

      <p aria-live="polite" className="min-h-5 text-sm">
        {error && <span className="text-destructive">{error}</span>}
      </p>
    </div>
  );
}
