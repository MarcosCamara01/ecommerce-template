"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export type McpAccess =
  | { status: "none" }
  | { status: "active"; expiresAt: string }
  | { status: "issued"; token: string; expiresAt: string };

interface McpAccessFormProps {
  action: (previous: McpAccess, form: FormData) => Promise<McpAccess>;
  endpoint: string;
  initial: McpAccess;
}

const day = (iso: string) => iso.slice(0, 10);

export function McpAccessForm({ action, endpoint, initial }: McpAccessFormProps) {
  const [access, submit, pending] = useActionState(action, initial);

  return (
    <form action={submit} className="mt-6 flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="mcp-endpoint" className="text-sm font-medium">Server URL</Label>
        <Input id="mcp-endpoint" readOnly value={endpoint} />
      </div>
      {access.status === "issued" && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="mcp-token" className="text-sm font-medium">Bearer token</Label>
          <Input
            id="mcp-token"
            readOnly
            value={access.token}
            autoComplete="off"
            onFocus={(event) => event.currentTarget.select()}
          />
        </div>
      )}
      <p role="status" className="text-sm">
        {access.status === "none" && "No token is active for this session."}
        {access.status === "active" &&
          `A token is active until ${day(access.expiresAt)}. A new one replaces it.`}
        {access.status === "issued" &&
          `Copy the token now. It is not shown again. It works until ${day(access.expiresAt)}.`}
      </p>
      <div className="flex gap-3">
        <Button type="submit" name="intent" value="issue" size="sm" aria-busy={pending || undefined}>
          {access.status === "none" ? "Create token" : "Replace token"}
        </Button>
        {access.status !== "none" && (
          <Button
            type="submit"
            name="intent"
            value="revoke"
            variant="outline"
            size="sm"
            aria-busy={pending || undefined}
          >
            Revoke
          </Button>
        )}
      </div>
    </form>
  );
}
