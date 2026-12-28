import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { isTalvyError, type ApprovalReport } from "talvy/core";

import { getTalvyContext } from "@/talvy/context";
import { runtimeFor } from "@/lib/data-access/talvy/runtime";

export const metadata = { referrer: "same-origin" } as const;

const PROBLEMS: ReadonlyMap<string, string> = new Map([
  [
    "CONFIRMATION_INVALID",
    "Not done. The record changed after this was requested. Ask your assistant to try again.",
  ],
  ["FORBIDDEN", "Not done. You do not have permission to approve this."],
  ["NOT_FOUND", "Not done. The record is gone, or you can no longer see it."],
  ["GUARD", "Not done. The record is not in a state that allows it."],
]);

function describeState(
  { status, note }: ApprovalReport,
  result: string | undefined,
): string | null {
  if (status !== "waiting") return note;
  return result === undefined
    ? null
    : (PROBLEMS.get(result) ?? "Not done. Try again.");
}

async function resolveConfirmationCaller(id: string) {
  const caller = await getTalvyContext({ headers: await headers() });
  if (!caller?.roles.includes("admin")) notFound();
  const runtime = runtimeFor(caller);
  const request = await runtime.store.getConfirmation(caller, id);
  if (!request) notFound();
  return { caller, runtime, request };
}

interface ApprovalProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ result?: string }>;
}

async function Approval({ params, searchParams }: ApprovalProps) {
  const [{ id }, { result }] = await Promise.all([params, searchParams]);
  const { caller, runtime, request } = await resolveConfirmationCaller(id);
  const report = await runtime.checkApproval(caller, id);

  async function approve() {
    "use server";
    const active = await resolveConfirmationCaller(id);
    let outcome = "done";
    try {
      const { status } = await active.runtime.confirmAction(active.caller, id);
      if (status === "guard_rejected") outcome = "GUARD";
      if (status === "outcome_unknown") outcome = "UNKNOWN";
    } catch (error) {
      if (!isTalvyError(error)) throw error;
      outcome = error.code;
    }
    redirect(`/approvals/${encodeURIComponent(id)}?result=${outcome}`);
  }

  async function refuse() {
    "use server";
    const active = await resolveConfirmationCaller(id);
    await active.runtime.cancelConfirmation(
      active.caller,
      id,
      "Refused by user",
    );
    redirect(`/approvals/${encodeURIComponent(id)}?result=refused`);
  }

  const message = describeState(report, result);

  return (
    <section className="mx-auto max-w-lg py-16">
      <h1 className="text-lg font-semibold">Confirm agent action</h1>
      <form action={approve} className="mt-4 space-y-4">
        <p className="text-sm">{request.summary}</p>
        {message !== null && (
          <p role="status" className="text-sm font-medium">
            {message}
          </p>
        )}
        {report.status === "waiting" && (
          <div className="flex gap-3">
            <button
              type="submit"
              className="rounded-md border px-4 py-2 text-sm font-medium"
            >
              Approve
            </button>
            <button
              type="submit"
              formAction={refuse}
              className="rounded-md border px-4 py-2 text-sm"
            >
              Refuse
            </button>
          </div>
        )}
      </form>
    </section>
  );
}

export default function ApprovalPage(props: ApprovalProps) {
  return (
    <Suspense>
      <Approval {...props} />
    </Suspense>
  );
}
