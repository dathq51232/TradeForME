import { Suspense } from "react";
import { requestTime, requireUser } from "@/lib/auth";
import { Notice, PageHeader } from "@/components/ui";
import { BillsApp } from "./bills-app";

// Electricity bills: customers, their accounts and monthly bills, filled from Excel (supabase/migrations/*_electricity_bills.sql).
// For admins only. This check picks what to show; the database refuses everyone else on every call.
export default function BillsPage() {
  return (
    <Suspense fallback={<p className="text-sm text-muted">Đang tải…</p>}>
      <Bills />
    </Suspense>
  );
}

async function Bills() {
  const { supabase } = await requireUser("/bills");
  const { data: admin, error } = await supabase.rpc("is_admin");
  if (!admin) {
    return (
      <>
        <PageHeader title="Hóa đơn điện" />
        <Notice tone="down">{error ? error.message : "Trang này chỉ dành cho admin."}</Notice>
      </>
    );
  }
  const [year, month] = new Date(requestTime()).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).split("-").map(Number);
  return <BillsApp today={{ year, month }} />;
}
