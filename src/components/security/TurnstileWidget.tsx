"use client";

import React, { useEffect, useRef } from "react";

interface TurnstileGlobalApi {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

function getTurnstile(): TurnstileGlobalApi | undefined {
  return (window as unknown as { turnstile?: TurnstileGlobalApi }).turnstile;
}

export function TurnstileWidget({
  siteKey,
  theme = "dark",
  resetSignal = 0,
  onToken,
}: {
  siteKey: string;
  theme?: "dark" | "light";
  resetSignal?: number;
  onToken: (token: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (!siteKey) return;

    const renderWidget = () => {
      const api = getTurnstile();
      if (!api || !containerRef.current) return;
      if (widgetIdRef.current) {
        try {
          api.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
      }
      widgetIdRef.current = api.render(containerRef.current, {
        sitekey: siteKey,
        theme,
        callback: (token: string) => onTokenRef.current(token),
        "expired-callback": () => onTokenRef.current(""),
        "error-callback": () => onTokenRef.current(""),
      });
    };

    if (getTurnstile()) {
      renderWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]'
      );
      if (existingScript) {
        existingScript.addEventListener("load", renderWidget);
      } else {
        const script = document.createElement("script");
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        script.onload = renderWidget;
        document.head.appendChild(script);
      }
    }

    return () => {
      const api = getTurnstile();
      if (widgetIdRef.current && api) {
        try {
          api.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, theme]);

  useEffect(() => {
    const api = getTurnstile();
    if (resetSignal > 0 && widgetIdRef.current && api) {
      try {
        api.reset(widgetIdRef.current);
        onTokenRef.current("");
      } catch {
        // ignore
      }
    }
  }, [resetSignal]);

  if (!siteKey) return null;
  return <div ref={containerRef} className="min-h-[65px] flex items-center" />;
}
