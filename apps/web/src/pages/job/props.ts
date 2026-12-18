import type { QueueItem } from "../../db";
import type { JobDetail } from "../../types";

export interface JobTabProps {
  job: JobDetail;
  /** Survey changes still waiting on this device. */
  queue: QueueItem[];
  onChanged: () => void;
}
