import { UNSWCourseOutline } from "@/lib/types";

function stripHtml(html: string): string {
  if (!html) return "";
  return html
    .replace(/<br\s*[\/]?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
}

function parseWeekString(weekStr: string): { week: number; weekLabel: string; dateRange: string } {
  const match = weekStr.match(/Week\s*(\d+)(?:\s*:\s*(.*))?/i);
  if (match) {
    const weekNum = parseInt(match[1], 10);
    return {
      week: weekNum,
      weekLabel: `Week ${weekNum}`,
      dateRange: match[2] ? match[2].trim() : ""
    };
  }
  return {
    week: 1,
    weekLabel: weekStr.trim(),
    dateRange: ""
  };
}

/** Fetches and normalizes a UNSW course outline from the public Course Outlines API. */
export async function fetchUNSWCourseOutline(
  courseCode: string,
  requestedYear?: string,
  requestedTerm?: string
): Promise<{
  outline: UNSWCourseOutline | null;
  closestYear?: string;
  isClosestMatch?: boolean;
  availableYears?: string[];
  availableTerms?: string[];
  error?: string;
}> {
  const cleanCode = courseCode.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const currentYear = new Date().getFullYear().toString();
  let targetYear = requestedYear || currentYear;

  const searchUrl = `https://courseoutlines.unsw.edu.au/v1/publicsitecourseoutlines/search?searchText=${cleanCode}&year=${targetYear}`;

  let searchRes: Response;
  try {
    searchRes = await fetch(searchUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
      }
    });
  } catch (err: any) {
    return { outline: null, error: `Failed to reach UNSW Course Outlines API: ${err.message}` };
  }

  if (!searchRes.ok) {
    return { outline: null, error: `UNSW Course Outline API returned HTTP ${searchRes.status}` };
  }

  const searchData = await searchRes.json();
  const facets = searchData.response?.facets || [];
  const yearFacet = facets.find((f: any) => f.name === "Year");
  const availableYears: string[] = yearFacet ? yearFacet.allValues.map((v: any) => v.label) : [];

  const results: any[] = searchData.response?.results || [];
  let matches = results.filter((r: any) => r.integrat_coursecode?.toUpperCase() === cleanCode);

  let isClosestMatch = false;
  let closestYear: string | undefined = undefined;

  // If no match in requested year, find closest available year
  if (matches.length === 0 && availableYears.length > 0) {
    for (const yr of availableYears) {
      if (yr === targetYear) continue;
      try {
        const fallbackRes = await fetch(
          `https://courseoutlines.unsw.edu.au/v1/publicsitecourseoutlines/search?searchText=${cleanCode}&year=${yr}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } }
        );
        if (fallbackRes.ok) {
          const fallbackData = await fallbackRes.json();
          const fbResults: any[] = fallbackData.response?.results || [];
          const fbMatches = fbResults.filter((r: any) => r.integrat_coursecode?.toUpperCase() === cleanCode);
          if (fbMatches.length > 0) {
            matches = fbMatches;
            closestYear = yr;
            isClosestMatch = true;
            targetYear = yr;
            break;
          }
        }
      } catch {}
    }
  }

  if (matches.length === 0) {
    return {
      outline: null,
      availableYears,
      availableTerms: [],
      error: `No published UNSW Course Outline found for ${cleanCode} in ${requestedYear || currentYear}.`
    };
  }

  // Extract all existing terms for this course in this year
  const availableTerms: string[] = Array.from(
    new Set(
      matches
        .map((m: any) => m.integrat_term || m.integrat_teachingperiod)
        .filter(Boolean)
    )
  );

  // Filter by term if specified
  let selected = matches[0];
  if (requestedTerm) {
    const cleanTerm = requestedTerm.toLowerCase();
    const termMatch = matches.find((m: any) => {
      const termName = (m.integrat_term || "").toLowerCase();
      const teachingPeriod = (m.integrat_teachingperiod || "").toLowerCase();
      return termName.includes(cleanTerm) || teachingPeriod.includes(cleanTerm);
    });
    if (termMatch) selected = termMatch;
  }

  // Fetch full detail
  if (!selected.primaryURL) {
    return { outline: null, error: "Course outline detail URL missing in search result" };
  }

  const detailRes = await fetch(selected.primaryURL, {
    headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }
  });

  if (!detailRes.ok) {
    return { outline: null, error: `Failed to fetch outline details (HTTP ${detailRes.status})` };
  }

  const detail = await detailRes.json();

  // Parse schedule
  const rawSchedule: any[] = Array.isArray(detail.integrat_CO_Schedule) ? detail.integrat_CO_Schedule : [];
  const schedule = rawSchedule.map((entry: any) => {
    const weekInfo = parseWeekString(entry.integrat_teachingweek || "");
    const cleanText = stripHtml(entry.integrat_content || "");
    const lines = cleanText.split("\n").filter((l) => l.trim().length > 0);
    const topic = lines[0] || `${entry.integrat_type || "Lecture"} ${weekInfo.week}`;
    const description = lines.length > 1 ? lines.slice(1).join("\n") : cleanText;

    return {
      week: weekInfo.week,
      weekLabel: weekInfo.weekLabel,
      type: entry.integrat_type || "Lecture",
      topic: topic.replace(/\.$/, "").trim(),
      description: description.trim(),
      dateRange: weekInfo.dateRange
    };
  });

  // Parse assessments
  const rawAssessments: any[] = Array.isArray(detail.integrat_CO_Assessment) ? detail.integrat_CO_Assessment : [];
  const assessments = rawAssessments.map((a: any) => ({
    title: a.integrat_assessmentname || a.integrat_title || "Assessment",
    type: a.integrat_assessmenttype,
    weight: a.integrat_weight ? `${a.integrat_weight}%` : undefined,
    dueDate: a.integrat_duedatestring || a.integrat_duedate,
    description: stripHtml(a.integrat_assessmentdescription || "")
  }));

  // Parse learning outcomes
  const rawLOs: any[] = Array.isArray(detail.integrat_CO_LearningOutcome) ? detail.integrat_CO_LearningOutcome : [];
  const learningOutcomes = rawLOs.map((lo: any, idx: number) => ({
    code: lo.integrat_locode || `CLO${idx + 1}`,
    description: stripHtml(lo.integrat_description || lo.integrat_lodescription || "")
  }));

  const outline: UNSWCourseOutline = {
    courseCode: cleanCode,
    courseName: detail.integrat_coursename || selected.integrat_coursename || cleanCode,
    year: targetYear,
    term: detail.integrat_term || selected.integrat_term || "Term 1",
    teachingPeriod: detail.integrat_teachingperiod || selected.integrat_teachingperiod,
    coid: selected.integrat_courseoutlineid || detail.integrat_courseoutlineid,
    school: detail.integrat_owningacademicunit,
    faculty: detail.integrat_owningfaculty,
    unitsOfCredit: detail.integrat_unitsofcredit || "6",
    courseSummary: stripHtml(detail.integrat_coursesummary || ""),
    courseAims: stripHtml(detail.integrat_courseaims || ""),
    handbookLink: detail.integrat_handbooklink,
    timetableLink: detail.integrat_timetablelink,
    deliveryMode: detail.integrat_deliverymode,
    deliveryFormat: detail.integrat_deliveryformat,
    schedule,
    assessments,
    learningOutcomes,
    lastUpdated: new Date().toISOString()
  };

  return {
    outline,
    closestYear,
    isClosestMatch,
    availableYears: availableYears.length > 0 ? availableYears : [targetYear],
    availableTerms: availableTerms.length > 0 ? availableTerms : [outline.term]
  };
}
