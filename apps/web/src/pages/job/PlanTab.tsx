import type { JobTabProps } from "./props";

export default function PlanTab({ job }: JobTabProps) {
  return <h1>Plan {job.number}</h1>;
}
