"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { runOAuthLaunchFlow } from "@/lib/vim/oauth";

function LaunchFlow() {
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void runOAuthLaunchFlow({
      searchParams,
      csrfKeyPrefix: "vim_csrf",
      redirectPath: "/launch",
      onError: setError,
      onExchanged: ({ accessToken, idToken }) => {
        sessionStorage.setItem("vim_access_token", accessToken);
        if (idToken) sessionStorage.setItem("vim_id_token", idToken);
        window.location.assign("/");
      },
    });
  }, [searchParams]);

  if (error) {
    return <p style={{ padding: 24 }}>CarePilot launch error: {error}</p>;
  }
  return <p style={{ padding: 24 }}>Launching CarePilot…</p>;
}

export default function LaunchPage() {
  return (
    <Suspense fallback={<p style={{ padding: 24 }}>Loading…</p>}>
      <LaunchFlow />
    </Suspense>
  );
}