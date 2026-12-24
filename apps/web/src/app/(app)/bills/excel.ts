import { toSheet, totals, type Bill, type SheetCell } from "@qt/shared/bills";

// .xlsx files are read and made in the browser: the file never leaves the admin's computer, only its checked rows do.
// The two libraries are loaded when first needed.

const head = (v: string | number | null) => ({ value: v ?? "", fontWeight: "bold" as const, backgroundColor: "#eeeeee" });
const money = "#,##0";

export async function readWorkbook(file: File): Promise<{ sheet: string; data: SheetCell[][] }[]> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Chỉ đọc được file .xlsx. File .xls hoặc .csv: mở bằng Excel rồi “Lưu thành” .xlsx.");
  if (file.size > 10 * 1024 * 1024) throw new Error("File lớn hơn 10 MB.");
  const { default: readXlsxFile } = await import("read-excel-file/browser");
  try {
    return await readXlsxFile(file);
  } catch {
    throw new Error("Không mở được file. File có thể bị hỏng hoặc đang đặt mật khẩu.");
  }
}

export async function saveBills(bills: Bill[], name: string) {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const rows = toSheet(bills), last = rows.length - 1;
  const at = rows[0].indexOf("Số tiền");
  const detail = rows.map((r, i) => r.map((v, c) =>
    i === 0 ? head(v) : v === "" || v == null ? null : c === at ? { value: Number(v), format: money, ...(i === last && { fontWeight: "bold" as const }) }
      : i === last ? { value: v, fontWeight: "bold" as const } : v));
  const t = totals(bills);
  const sum = (label: string, n: number, v: number) => [label, n, { value: v, format: money }];
  await writeXlsxFile([
    { sheet: "Chi tiết hóa đơn", data: detail, stickyRowsCount: 1, columns: [6, 28, 14, 14, 18, 16, 12, 8, 16, 14, 16, 14, 18].map((width) => ({ width })) },
    {
      sheet: "Tổng hợp", columns: [{ width: 34 }, { width: 14 }, { width: 18 }],
      data: [
        ["", "Số hóa đơn", "Số tiền"].map(head),
        sum("Tổng cộng", t.n, t.total), sum("Điện lực: đã thanh toán", t.paid_n, t.paid),
        sum("Điện lực: chưa thanh toán", t.unpaid_n, t.unpaid), sum("Chưa xác minh", t.unknown_n, t.unknown),
        ["Số khách hàng", new Set(bills.map((b) => b.customer_id)).size, null],
      ],
    },
  ]).toFile(name);
}

export async function saveTemplate() {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const heads = ["Mã khách hàng", "Tên khách hàng", "Số điện thoại", "Địa chỉ", "Khu vực", "Đơn vị điện lực", "Kỳ hóa đơn", "Số tiền", "Hạn thanh toán", "Trạng thái"];
  await writeXlsxFile([
    { sheet: "Nhập liệu", data: [heads.map(head)], stickyRowsCount: 1, columns: heads.map(() => ({ width: 20 })) },
    {
      sheet: "Hướng dẫn", columns: [{ width: 22 }, { width: 90 }],
      data: [
        [head("Cột"), head("Cách điền")],
        ["Mã khách hàng", "Bắt buộc. Mã in trên hóa đơn điện, ví dụ PE01000123456."],
        ["Kỳ hóa đơn", "Ví dụ 12/2026. Để trống thì lấy tháng bạn chọn trên trang."],
        ["Số tiền", "Số nguyên đồng. Để trống thì chỉ lưu khách hàng, không tạo hóa đơn."],
        ["Đơn vị điện lực", "EVNHANOI, EVNHCMC, EVNNPC, EVNCPC hoặc EVNSPC. Có thể để trống."],
        ["Trạng thái", "Đã thanh toán / Chưa thanh toán (theo điện lực). Để trống nếu chưa biết."],
        ["Kỳ trong tháng", "Chỉ thêm cột này khi một mã có nhiều hóa đơn trong tháng: 1, 2, 3."],
        ["Cột khác nhận được", "Số hóa đơn, Điện năng tiêu thụ, Ngày phát hành. Cột lạ sẽ được bỏ qua và báo lại."],
      ],
    },
  ]).toFile("mau-nhap-hoa-don-dien.xlsx");
}
