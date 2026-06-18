import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface AssignedCode {
  code: string;
  name: string;
  value: number;
  redemptionId: number;
  assignedAt: string;
}

export interface OrderRecord {
  orderId: string;
  productId: string;
  productName: string;
  redemptionValue: number;
  priceCents: number;
  createdAt: string;
  assignedCode?: AssignedCode;
}

interface ReservedCodeRecord {
  orderId: string;
  value: number;
  reservedAt: string;
}

interface StoreData {
  orders: Record<string, OrderRecord>;
  reservedCodes: Record<string, ReservedCodeRecord>;
}

function cloneAssignedCode(code: AssignedCode | undefined): AssignedCode | undefined {
  return code ? { ...code } : undefined;
}

function cloneOrder(order: OrderRecord | undefined): OrderRecord | undefined {
  return order
    ? {
        ...order,
        assignedCode: cloneAssignedCode(order.assignedCode),
      }
    : undefined;
}

export class OrderStore {
  private readonly filePath: string;
  private cache: StoreData | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  getOrder(orderId: string): OrderRecord | undefined {
    const order = this.load().orders[orderId];
    return cloneOrder(order);
  }

  upsertOrder(order: OrderRecord): OrderRecord {
    const data = this.load();
    const current = data.orders[order.orderId];
    data.orders[order.orderId] = {
      ...current,
      ...order,
      assignedCode: order.assignedCode ?? current?.assignedCode,
    };
    this.save(data);
    return cloneOrder(data.orders[order.orderId]) as OrderRecord;
  }

  assignCode(orderId: string, assignedCode: AssignedCode): OrderRecord {
    const data = this.load();
    const order = data.orders[orderId];
    if (!order) {
      throw new Error(`order not found: ${orderId}`);
    }

    data.orders[orderId] = {
      ...order,
      assignedCode: { ...assignedCode },
    };
    data.reservedCodes[assignedCode.code] = {
      orderId,
      value: assignedCode.value,
      reservedAt: assignedCode.assignedAt,
    };
    this.save(data);
    return cloneOrder(data.orders[orderId]) as OrderRecord;
  }

  listReservedCodes(): Set<string> {
    return new Set(Object.keys(this.load().reservedCodes));
  }

  private ensureDir(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
  }

  private load(): StoreData {
    if (this.cache) {
      return this.cache;
    }

    this.ensureDir();
    if (!existsSync(this.filePath)) {
      this.cache = { orders: {}, reservedCodes: {} };
      return this.cache;
    }

    try {
      const raw = readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<StoreData>;
      const data: StoreData = {
        orders: parsed.orders ?? {},
        reservedCodes: parsed.reservedCodes ?? {},
      };

      for (const order of Object.values(data.orders)) {
        if (order.assignedCode && !data.reservedCodes[order.assignedCode.code]) {
          data.reservedCodes[order.assignedCode.code] = {
            orderId: order.orderId,
            value: order.assignedCode.value,
            reservedAt: order.assignedCode.assignedAt,
          };
        }
      }

      this.cache = data;
      return data;
    } catch {
      this.cache = { orders: {}, reservedCodes: {} };
      return this.cache;
    }
  }

  private save(data: StoreData): void {
    this.ensureDir();
    const tempFile = `${this.filePath}.${process.pid}.tmp`;
    writeFileSync(tempFile, JSON.stringify(data, null, 2));
    renameSync(tempFile, this.filePath);
    this.cache = data;
  }
}
