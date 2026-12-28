"use client";

import { FaGoogle } from "react-icons/fa6";

import { Button } from "@/components/ui/button";

interface GoogleAuthOptionProps {
  disabled: boolean;
  loading: boolean;
  onContinue: () => void;
}

export function GoogleAuthOption({
  disabled,
  loading,
  onContinue,
}: GoogleAuthOptionProps) {
  return (
    <>
      <div
        aria-hidden="true"
        className="flex items-center gap-3 text-13 text-muted"
      >
        <span className="h-px grow bg-fg/25" />
        <span>or</span>
        <span className="h-px grow bg-fg/25" />
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={onContinue}
        disabled={disabled}
        className="w-full"
      >
        <FaGoogle className="size-4" aria-hidden="true" />
        {loading ? "Connecting to Google…" : "Continue with Google"}
      </Button>
    </>
  );
}
