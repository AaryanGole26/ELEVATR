import type { ApplicationStatus } from "@/shared/types";

/** The five floors a candidate moves through, in the words both sides see. */
export const FLOORS = ["Applied", "Shortlisted", "Interview", "Reviewed", "Selected"] as const;

const STAGES: Record<ApplicationStatus, { floor: number; label: string }> = {
  pending: { floor: 1, label: "Applied" },
  screened: { floor: 1, label: "Below minimum" },
  shortlisted: { floor: 2, label: "Shortlisted" },
  interview: { floor: 3, label: "Interview" },
  interviewed: { floor: 4, label: "Interviewed" },
  selected: { floor: 5, label: "Selected" },
  rejected: { floor: 1, label: "Not selected" }
};

export function stageOf(status: string | null | undefined) {
  return STAGES[status as ApplicationStatus] ?? STAGES.pending;
}
