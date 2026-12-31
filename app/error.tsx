"use client";

import { useEffect } from "react";
import { Notice } from "@/shared/components/ui";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="shell">
      <Notice title="This page didn't load" action={<button type="button" className="btn" onClick={reset}>Try again</button>}>
        <p>Nothing you saved has been lost.</p>
      </Notice>
    </div>
  );
}
