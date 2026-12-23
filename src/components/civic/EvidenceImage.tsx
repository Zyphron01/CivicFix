"use client";

import React, { useState, useEffect } from "react";
import Image from "next/image";

interface EvidenceImageProps {
  src?: string | null;
  alt: string;
  sizes?: string;
  className?: string;
  fallbackText?: string;
  dark?: boolean;
}

/**
 * Renders a Next.js Image with an automatic `onError` fallback placeholder
 * so missing or expired storage objects never display broken image icons.
 */
export function EvidenceImage({
  src,
  alt,
  sizes = "(max-width: 768px) 100vw, 448px",
  className = "object-cover",
  fallbackText = "📷 Photo unavailable",
  dark = false,
}: EvidenceImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const isValidSrc =
    Boolean(src) &&
    typeof src === "string" &&
    (src.startsWith("http://") || src.startsWith("https://") || src.startsWith("/") || src.startsWith("blob:"));

  if (!isValidSrc || failed) {
    return (
      <div
        className={`w-full h-full flex items-center justify-center text-xs font-mono p-4 text-center ${
          dark ? "text-slate-500" : "text-slate-400"
        }`}
      >
        {fallbackText}
      </div>
    );
  }

  return (
    <Image
      src={src as string}
      alt={alt}
      fill
      sizes={sizes}
      unoptimized={src!.startsWith("blob:")}
      className={className}
      onError={() => setFailed(true)}
    />
  );
}
