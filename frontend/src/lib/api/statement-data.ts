import type { MTDRecord, Order } from "@/types";
import { apiClient } from "./client";
import { transformMTDRecord, type BackendMTDRecord } from "./mtd";
import { transformOrder, type BackendOrder } from "./orders";
import { fetchAllListPages } from "./pagination";

const ORDER_ID_BATCH = 100;

/** The exact orders behind a set of mixes, whatever board they are on. */
export async function fetchOrdersByIdsApi(
  orderIds: readonly string[]
): Promise<Order[]> {
  const ids = [...new Set(orderIds.filter(Boolean))];
  const orders: Order[] = [];
  for (let i = 0; i < ids.length; i += ORDER_ID_BATCH) {
    const batch = ids.slice(i, i + ORDER_ID_BATCH).join(",");
    const res = await apiClient.get<{ orders: BackendOrder[] }>(
      `/api/orders?ids=${batch}&page_size=${ORDER_ID_BATCH}`
    );
    orders.push(...res.orders.map((o) => transformOrder(o)));
  }
  return orders;
}

export async function fetchStatementDataApi(): Promise<{
  records: MTDRecord[];
  orders: Order[];
}> {
  const rows = await fetchAllListPages<BackendMTDRecord>(
    "/api/mtd/board?scope=payroll",
    "mtd",
    { pageSize: 200 }
  );
  const records = rows.map(transformMTDRecord);
  const orders = await fetchOrdersByIdsApi(
    records.map((r) => r.orderId ?? "")
  );
  return { records, orders };
}
