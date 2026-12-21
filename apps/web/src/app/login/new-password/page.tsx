import { Suspense } from "react";
import { redirect } from "next/navigation";
import { MEMBER_HOME, memberOf } from "@/lib/member";
import { createClient } from "@/lib/supabase/server";
import { NewPasswordForm } from "./form";

// The link of a "forgot password" email lands here, signed in by /auth/callback.
export default function NewPasswordPage() {
  return (
    <main className="flex min-h-screen flex-1 items-center justify-center px-4 py-12 sm:px-6">
      <Suspense fallback={null}>
        <SignedInOnly />
      </Suspense>
    </main>
  );
}

async function SignedInOnly() {
  const { data } = await (await createClient()).auth.getClaims();
  if (!data?.claims?.sub) redirect("/login?mode=forgot");
  if (memberOf(data.claims)) redirect(MEMBER_HOME);
  return <NewPasswordForm email={String(data.claims.email ?? "")} />;
}
