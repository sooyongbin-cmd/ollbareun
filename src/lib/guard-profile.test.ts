import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGuardProfile,
  getRecentOneYearDateRange,
  loadGuardProfile,
  type GuardProfileAttendanceInput,
  type GuardProfileScheduleInput,
  type GuardProfileScheduledAttendanceInput,
  type GuardProfileWorksiteInput,
} from "./guard-profile";
import { getSupabaseAdmin } from "./supabase-admin";

vi.mock("./supabase-admin", () => ({ getSupabaseAdmin: vi.fn() }));

const schedules: GuardProfileScheduleInput[] = [
  {
    id: "assign-2",
    employee_id: "emp-1",
    worksite_id: "work-2",
    start_date: "2026-06-01",
    end_date: "2026-06-30",
  },
  {
    id: "assign-1",
    employee_id: "emp-1",
    worksite_id: "work-1",
    start_date: "2026-05-01",
    end_date: "2026-05-31",
  },
  {
    id: "assign-other",
    employee_id: "emp-2",
    worksite_id: "work-3",
    start_date: "2026-04-01",
    end_date: "2026-04-30",
  },
];

const worksites: GuardProfileWorksiteInput[] = [
  { id: "work-1", name: "본사" },
  { id: "work-2", name: "문현동현장" },
];

describe("guard profile data", () => {
  it("judges lateness against that day's saved schedule instead of the assignment default", () => {
    const profile = buildGuardProfile({
      employeeId: "emp-1", today: "2026-05-31", worksites,
      schedules: [{ ...schedules[1], in_time: "07:00" }],
      attendance: [
        { employee_id: "emp-1", work_date: "2026-05-23", intime: "2026-05-22T23:00:00Z", work_intime: "2026-05-22T23:00:00Z", work_outtime: "2026-05-23T08:00:00Z" },
        { employee_id: "emp-1", work_date: "2026-05-30", intime: "2026-05-29T23:00:00Z", work_intime: "2026-05-29T23:01:00Z", work_outtime: "2026-05-30T08:00:00Z" },
      ],
    });
    expect(profile.attendanceDetails.map(row => row.status)).toEqual(["정상 출근", "지각 출근"]);
  });

  it("sorts the guard work schedule by period", () => {
    expect(
      buildGuardProfile({
        employeeId: "emp-1",
        today: "2026-06-04",
        schedules,
        worksites,
        attendance: [],
      }).schedules,
    ).toEqual([
      { id: "assign-1", period: "2026-05-01 ~ 2026-05-31", worksiteName: "본사" },
      { id: "assign-2", period: "2026-06-01 ~ 2026-06-30", worksiteName: "문현동현장" },
    ]);
  });

  it("returns the employee's planned attendance for weekly schedule rendering", () => {
    const scheduledAttendance: GuardProfileScheduledAttendanceInput[] = [
      { work_assignment_id: "assign-1", work_date: "2026-09-14", intime: "2026-09-14T21:00:00.000Z", outtime: null },
      { work_assignment_id: "assign-1", work_date: "2026-09-18", intime: "2026-09-18T21:00:00.000Z", outtime: null },
      { work_assignment_id: "assign-1", work_date: "2026-09-21", intime: null, outtime: "2026-09-21T21:00:00.000Z" },
      { work_assignment_id: "assign-other", work_date: "2026-09-18", intime: "2026-09-18T21:00:00.000Z", outtime: null },
    ];
    const profile = buildGuardProfile({
      employeeId: "emp-1",
      today: "2026-09-18",
      schedules: [
        { ...schedules[1], start_date: "2026-09-14", end_date: "2026-09-22" },
        schedules[2],
      ],
      worksites,
      attendance: [],
      scheduledAttendance,
    });

    expect(profile.plannedAttendance).toEqual([
      {
        assignmentId: "assign-1",
        workDate: "2026-09-14",
        inTime: "2026-09-14T21:00:00.000Z",
        outTime: null,
        isLeave: false,
      },
      {
        assignmentId: "assign-1",
        workDate: "2026-09-18",
        inTime: "2026-09-18T21:00:00.000Z",
        outTime: null,
        isLeave: false,
      },
      {
        assignmentId: "assign-1",
        workDate: "2026-09-21",
        inTime: null,
        outTime: "2026-09-21T21:00:00.000Z",
        isLeave: false,
      },
    ]);
  });

  it("summarizes monthly attendance for the recent one year in month order", () => {
    const attendance: GuardProfileAttendanceInput[] = [
      {
        employee_id: "emp-1",
        work_date: "2025-06-03",
        work_intime: "2025-06-03T00:00:00.000Z",
        work_outtime: "2025-06-03T09:00:00.000Z",
      },
      {
        employee_id: "emp-1",
        work_date: "2025-06-04",
        work_intime: "2025-06-04T00:00:00.000Z",
        work_outtime: "2025-06-04T09:00:00.000Z",
      },
      {
        employee_id: "emp-1",
        work_date: "2026-05-01",
        work_intime: "2026-05-01T00:00:00.000Z",
        work_outtime: "2026-05-01T08:30:00.000Z",
      },
      {
        employee_id: "emp-1",
        work_date: "2026-05-02",
        work_intime: "2026-05-02T00:00:00.000Z",
        work_outtime: null,
      },
      {
        employee_id: "emp-1",
        work_date: "2026-05-03",
        work_intime: "2026-05-03T09:00:00.000Z",
        work_outtime: "2026-05-03T08:00:00.000Z",
      },
      {
        employee_id: "emp-1",
        work_date: "2026-06-04",
        work_intime: "2026-06-04T00:00:00.000Z",
        work_outtime: "2026-06-04T01:15:00.000Z",
      },
      {
        employee_id: "emp-2",
        work_date: "2026-06-04",
        work_intime: "2026-06-04T00:00:00.000Z",
        work_outtime: "2026-06-04T01:00:00.000Z",
      },
    ];

    expect(
      buildGuardProfile({
        employeeId: "emp-1",
        today: "2026-06-04",
        schedules,
        worksites,
        attendance,
      }).monthlyAttendance,
    ).toEqual([
      { yearMonth: "2025-06", attendanceDays: 1, workHoursTotal: "9시간" },
      { yearMonth: "2026-05", attendanceDays: 3, workHoursTotal: "8시간 30분" },
      { yearMonth: "2026-06", attendanceDays: 1, workHoursTotal: "1시간 15분" },
    ]);
  });

  it("preserves overnight work hours and prioritizes leave over duplicate absences", () => {
    const profile = buildGuardProfile({
      employeeId: "emp-1", today: "2026-05-31", worksites, schedules,
      attendance: [
        { employee_id: "emp-1", work_date: "2026-05-29", intime: "2026-05-29T11:00:00Z", work_intime: "2026-05-29T11:00:00Z", work_outtime: "2026-05-29T23:30:00Z" },
      ],
      scheduledAttendance: [
        { work_assignment_id: "assign-1", work_date: "2026-05-30", intime: "2026-05-30T11:00:00Z", outtime: "2026-05-30T23:00:00Z" },
        { work_assignment_id: "assign-1", work_date: "2026-05-30", intime: "2026-05-30T11:00:00Z", outtime: "2026-05-30T23:00:00Z", intime_status: "3" },
      ],
    });
    expect(profile.attendanceDetails).toEqual([{ workDate: "2026-05-29", status: "정상 출근", timeRange: "(20:00~08:30)" }]);
    expect(profile.monthlyAttendance).toEqual([{ yearMonth: "2026-05", attendanceDays: 1, workHoursTotal: "12시간 30분" }]);
    expect(profile.absenceDetails).toEqual([{ workDate: "2026-05-30", reason: "휴가" }]);
  });

  it("calculates the recent one year range from today", () => {
    expect(getRecentOneYearDateRange("2026-06-04")).toEqual({
      startDate: "2025-06-04",
      endDate: "2026-06-04",
    });
  });

  it("includes absence-only months and excludes records after today", () => {
    expect(
      buildGuardProfile({
        employeeId: "emp-1",
        today: "2026-06-04",
        schedules,
        worksites,
        attendance: [],
        scheduledAttendance: [
          {
            work_assignment_id: "assign-1",
            work_date: "2026-05-10",
            intime: "2026-05-10T00:00:00.000Z",
            outtime: "2026-05-10T09:00:00.000Z",
          },
          {
            work_assignment_id: "assign-2",
            work_date: "2026-06-05",
            intime: "2026-06-05T00:00:00.000Z",
            outtime: "2026-06-05T09:00:00.000Z",
          },
        ],
      }),
    ).toMatchObject({
      monthlyAttendance: [{ yearMonth: "2026-05", attendanceDays: 0, workHoursTotal: "0분" }],
      absenceDetails: [{ workDate: "2026-05-10", reason: "결근" }],
    });
  });
});

describe("guard profile loading", () => {
  const dataRows = [
    { employee_id: "emp-1", worksite_id: "work-1", work_date: "2025-12-01", intime: "2025-11-30T23:00:00Z", outtime: "2025-12-01T08:00:00Z", intime_status: null, work_intime: null, work_outtime: null },
    { employee_id: "emp-1", worksite_id: "work-1", work_date: "2026-06-03", intime: "2026-06-02T23:00:00Z", outtime: "2026-06-03T08:00:00Z", intime_status: null, work_intime: "2026-06-02T23:00:00Z", work_outtime: "2026-06-03T08:00:00Z" },
    { employee_id: "emp-1", worksite_id: "work-1", work_date: "2026-06-04", intime: "2026-06-03T23:00:00Z", outtime: "2026-06-04T08:00:00Z", intime_status: "3", work_intime: null, work_outtime: null },
    { employee_id: "emp-1", worksite_id: "work-2", work_date: "2026-06-29", intime: "2026-06-28T23:00:00Z", outtime: "2026-06-29T08:00:00Z", intime_status: null, work_intime: null, work_outtime: null },
    { employee_id: "emp-1", worksite_id: "work-2", work_date: "2028-01-01", intime: "2027-12-31T23:00:00Z", outtime: "2028-01-01T08:00:00Z", intime_status: null, work_intime: null, work_outtime: null },
  ];
  const assignmentRows = [
    { ...schedules[1], start_date: "2025-11-01", end_date: "2026-06-04", worksite: worksites[0] },
    { ...schedules[0], start_date: "2026-06-05", end_date: "2031-06-30", worksite: worksites[1] },
  ];
  type Query = { table: string; select?: string; employee?: string; gte?: string; gt?: string; lte?: string; limit?: number };
  const queries: Query[] = [];

  function mockDb(rows = dataRows, assignments = assignmentRows, failOptional = false) {
    queries.length = 0;
    const from = vi.fn((table: string) => {
      const query: Query = { table };
      queries.push(query);
      const builder = {
        select: (columns: string) => { query.select = columns; return builder; },
        eq: (_key: string, value: string) => { query.employee = value; return builder; },
        gte: (_key: string, value: string) => { query.gte = value; return builder; },
        gt: (_key: string, value: string) => { query.gt = value; return builder; },
        lte: (_key: string, value: string) => { query.lte = value; return builder; },
        order: () => builder,
        limit: (value: number) => { query.limit = value; return builder; },
        then: (resolve: (value: unknown) => void) => {
          if (table === "work_assignments") {
            resolve({ data: assignments, error: null });
          } else {
            if (failOptional && query.select?.includes("intime_status")) {
              resolve({ data: null, error: { message: "missing optional field" } });
              return;
            }
            const filtered = rows.filter((row) => row.employee_id === query.employee
              && (!query.gte || row.work_date >= query.gte)
              && (!query.gt || row.work_date > query.gt)
              && (!query.lte || row.work_date <= query.lte));
            resolve({ data: filtered.slice(0, query.limit ?? 1000), error: null });
          }
        },
      };
      return builder;
    });
    vi.mocked(getSupabaseAdmin).mockReturnValue({ from } as unknown as ReturnType<typeof getSupabaseAdmin>);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-04T10:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the full historical and sparse future response with disjoint queries and only assigned worksites", async () => {
    mockDb();
    const profile = await loadGuardProfile("emp-1");
    const expected = buildGuardProfile({
      employeeId: "emp-1", today: "2026-06-04", schedules: assignmentRows, worksites,
      attendance: dataRows,
      scheduledAttendance: dataRows.map((row) => ({
        ...row, work_assignment_id: row.worksite_id === "work-1" ? "assign-1" : "assign-2",
      })),
    });
    expect(profile).toEqual(expected);
    expect(profile.absenceDetails).toEqual([
      { workDate: "2025-12-01", reason: "결근" },
      { workDate: "2026-06-04", reason: "휴가" },
    ]);
    expect(profile.plannedAttendance.map((row) => row.workDate)).toEqual(["2026-06-03", "2026-06-04", "2026-06-29", "2028-01-01"]);
    expect(queries).toHaveLength(3);
    expect(queries[0]).toMatchObject({ table: "work_assignments", employee: "emp-1", select: expect.stringContaining("worksite:worksites") });
    expect(queries[1]).toMatchObject({ table: "work_record", gte: "2025-06-04", lte: "2026-06-04" });
    expect(queries[2]).toMatchObject({ table: "work_record", gt: "2026-06-04", lte: "2031-06-30" });
  });

  it("continues beyond the REST row limit without dropping future weekly schedules", async () => {
    const future = Array.from({ length: 1001 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 5, 5 + index)).toISOString().slice(0, 10);
      return { ...dataRows[3], work_date: date };
    });
    mockDb([...dataRows.slice(0, 3), ...future]);
    const profile = await loadGuardProfile("emp-1");
    expect(profile.plannedAttendance).toHaveLength(1003);
    expect(profile.plannedAttendance.at(-1)?.workDate).toBe(future.at(-1)?.work_date);
    expect(queries[3].gt).toBe(future[999].work_date);
  });

  it("compact mode keeps all days of the four selectable actual weeks without reading years of future details", async () => {
    const future = Array.from({ length: 1001 }, (_, index) => {
      const date = new Date(Date.UTC(2026, 5, 5 + index)).toISOString().slice(0, 10);
      return { ...dataRows[3], work_date: date };
    });
    mockDb([...dataRows.slice(0, 3), ...future]);
    const profile = await loadGuardProfile("emp-1", { compactWeeks: true });
    expect(profile.plannedAttendance[0]?.workDate).toBe("2026-06-03");
    expect(profile.plannedAttendance.at(-1)?.workDate).toBe("2026-06-28");
    expect(profile.plannedAttendance).toHaveLength(26);
    expect(queries).toHaveLength(3);
    expect(queries[2].limit).toBe(64);
    expect(profile.monthlyAttendance).toEqual([
      { yearMonth: "2025-12", attendanceDays: 0, workHoursTotal: "0분" },
      { yearMonth: "2026-06", attendanceDays: 1, workHoursTotal: "9시간" },
    ]);
  });

  it("compact mode preserves sparse future weeks, rather than truncating by calendar days", async () => {
    mockDb();
    const profile = await loadGuardProfile("emp-1", { compactWeeks: true });
    expect(profile.plannedAttendance.map((row) => row.workDate)).toEqual(["2026-06-03", "2026-06-04", "2026-06-29", "2028-01-01"]);
  });

  it("still loads completed attendance if optional scheduled fields are unavailable", async () => {
    mockDb(dataRows, assignmentRows, true);
    const profile = await loadGuardProfile("emp-1");
    expect(profile.attendanceDetails).toEqual([{ workDate: "2026-06-03", status: "정상 출근", timeRange: "(08:00~17:00)" }]);
    expect(profile.plannedAttendance).toEqual([]);
    expect(profile.absenceDetails).toEqual([]);
    expect(queries[2].select).not.toContain("intime_status");
  });

  it("skips the future read without assignments but keeps historical attendance", async () => {
    mockDb(dataRows, []);
    const profile = await loadGuardProfile("emp-1");
    expect(profile.schedules).toEqual([]);
    expect(profile.monthlyAttendance).toEqual([{ yearMonth: "2026-06", attendanceDays: 1, workHoursTotal: "9시간" }]);
    expect(queries).toHaveLength(2);
  });
});
