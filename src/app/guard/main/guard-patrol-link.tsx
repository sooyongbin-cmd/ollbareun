"use client";

import Link from "next/link";
import { useGuardScheduleAvailability } from "./use-guard-schedule-availability";

export default function GuardPatrolLink() {
  const { canAccessWorkReports } = useGuardScheduleAvailability();

  return canAccessWorkReports ? (
    <Link className="guard-menu-button" href="/guard/main/work">
      순찰
    </Link>
  ) : (
    <button aria-disabled="true" className="guard-menu-button" disabled type="button">
      순찰
    </button>
  );
}
