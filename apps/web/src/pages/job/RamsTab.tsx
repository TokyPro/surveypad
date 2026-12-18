import type { JobTabProps } from "./props";

export default function RamsTab({ job }: JobTabProps) {
  return <h1>RAMS {job.number}</h1>;
}
