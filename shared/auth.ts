import { headers } from "next/headers";
import { getAuth } from "@/shared/auth-config";
import type { UserRole } from "@/shared/types";

export type CurrentUser = { id: string; email: string; role: UserRole };

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) return null;
  const { id, email, role } = session.user;
  return role === "hr" || role === "candidate" ? { id, email, role } : null;
}

export async function requireRole(role: UserRole) {
  const user = await getCurrentUser();
  if (!user) return { ok: false as const, status: 401, message: "Authentication required" };
  if (user.role !== role) return { ok: false as const, status: 403, message: "Forbidden for this role" };
  return { ok: true as const, user };
}
