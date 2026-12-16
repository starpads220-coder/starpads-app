import type { EmployeeRole } from "@/types";

export const ROLE_ROUTES: Record<EmployeeRole, string[]> = {
  ADMIN: [
    "/admin",
    "/production",
    "/storage",
    "/inventory",
    "/sales",
    "/expenses",
    "/banking",
    "/payments",
    "/analytics",
    "/profit",
    "/admin/employees",
    "/admin/targets",
    "/admin/users",
  ],
  PRODUCTION_SUPERVISOR: [
    "/expenses",
    "/production",
    "/storage",
    "/inventory",
    "/payments",
    "/admin/employees",
    "/admin/targets",
  ],
  WORKER: [],
  STORE_MANAGER: ["/storage", "/inventory"],
  SALES_STAFF: ["/sales", "/production", "/storage"],
  FINANCE: ["/payments", "/analytics", "/banking", "/expenses", "/inventory"],
  FINANCIAL_MANAGER: [
    "/production",
    "/storage",
    "/inventory",
    "/payments",
    "/admin/employees",
    "/admin/targets",
    "/sales",
    "/expenses",
    "/banking",
    "/analytics",
  ],
  SALES_MANAGER: [
    "/production",
    "/storage",
    "/payments",
    "/admin/employees",
    "/admin/targets",
    "/sales",
  ],
};

export function isRouteAllowed(role: EmployeeRole | null | undefined, pathname: string): boolean {
  if (!role) return false;
  if (pathname === "/profit" || pathname.startsWith("/profit/")) return role === "ADMIN";
  if (pathname === "/accounts") return ["ADMIN", "FINANCIAL_MANAGER", "FINANCE", "SALES_MANAGER", "SALES_STAFF"].includes(role);
  if (pathname === "/profile" || pathname.startsWith("/profile/")) return true;
  if (pathname === "/no-access") return true;
  const routes = ROLE_ROUTES[role];
  if (!routes) return false;
  return routes.some((route) => pathname === route || pathname.startsWith(route + "/"));
}
