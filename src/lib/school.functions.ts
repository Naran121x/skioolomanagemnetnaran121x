import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const sessionSchema = z.object({ accessToken: z.string().min(20) });

const studentSchema = sessionSchema.extend({
  fullName: z.string().trim().min(1).max(160),
  studentNumber: z.string().trim().max(40).optional(),
  gradeLevel: z.string().trim().min(1).max(30),
  section: z.string().trim().max(30).optional(),
  house: z.string().trim().max(80).optional(),
});

type Student = {
  id: string;
  student_number: string | null;
  full_name: string;
  grade_level: string;
  section: string | null;
  house: string | null;
  enrollment_status: "active" | "inactive" | "graduated";
  created_at: string;
};

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Supabase is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY.");
  }
  return { url: url.replace(/\/$/, ""), anonKey };
}

async function authorizedHeaders(accessToken: string) {
  const { url, anonKey } = getSupabaseConfig();
  const headers = { apikey: anonKey, Authorization: `Bearer ${accessToken}` };
  const response = await fetch(`${url}/auth/v1/user`, { headers, cache: "no-store" });
  if (!response.ok) throw new Error("Your session is invalid or expired. Please sign in again.");
  const user = (await response.json()) as { id?: string };
  if (!user.id) throw new Error("Supabase did not return a user for this session.");
  return { url, userId: user.id, headers: { ...headers, "Content-Type": "application/json" } };
}

export const listStudents = createServerFn({ method: "GET" })
  .inputValidator((input) => sessionSchema.parse(input))
  .handler(async ({ data }): Promise<Student[]> => {
    const { url, headers } = await authorizedHeaders(data.accessToken);
    const response = await fetch(
      `${url}/rest/v1/students?select=id,student_number,full_name,grade_level,section,house,enrollment_status,created_at&order=full_name.asc`,
      { headers, cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Could not load students (${response.status}).`);
    return response.json() as Promise<Student[]>;
  });

export const createStudent = createServerFn({ method: "POST" })
  .inputValidator((input) => studentSchema.parse(input))
  .handler(async ({ data }): Promise<Student> => {
    const { url, userId, headers } = await authorizedHeaders(data.accessToken);
    const profileResponse = await fetch(
      `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=school_id,role`,
      { headers, cache: "no-store" },
    );
    if (!profileResponse.ok) throw new Error("Could not verify your school membership.");
    const profiles = (await profileResponse.json()) as Array<{ school_id: string; role: string }>;
    const profile = profiles[0];
    if (!profile?.school_id || !["admin", "teacher"].includes(profile.role)) {
      throw new Error("Your account cannot enroll students. Ask a school administrator for access.");
    }
    const response = await fetch(`${url}/rest/v1/students?select=*`, {
      method: "POST",
      headers: { ...headers, Prefer: "return=representation" },
      body: JSON.stringify({
        school_id: profile.school_id,
        full_name: data.fullName,
        student_number: data.studentNumber || null,
        grade_level: data.gradeLevel,
        section: data.section || null,
        house: data.house || null,
      }),
      cache: "no-store",
    });
    if (!response.ok) {
      const details = await response.text();
      console.error("Student create failed:", response.status, details);
      throw new Error(response.status === 403
        ? "Your account cannot enroll students. Ask a school administrator for access."
        : "Could not create the student record.");
    }
    const rows = (await response.json()) as Student[];
    if (!rows[0]) throw new Error("Supabase did not return the created student.");
    return rows[0];
  });
