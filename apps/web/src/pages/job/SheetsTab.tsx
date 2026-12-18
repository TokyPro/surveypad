import type { JobTabProps } from "./props";

export default function SheetsTab({ job }: JobTabProps) {
  return <h1>Job &amp; Stock sheets {job.number}</h1>;
}
