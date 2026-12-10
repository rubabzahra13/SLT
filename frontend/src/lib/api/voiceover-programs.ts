import { apiClient } from "./client";

export type VoiceoverProgramLink = {
  orderId: string | null;
  mtdId: string | null;
  teamName: string | null;
  contactName: string | null;
};

/** Every active (not archived) school / program name in the system. */
export async function fetchVoiceoverProgramsApi(): Promise<string[]> {
  const res = await apiClient.get<{ names: string[] }>(
    "/api/payroll-addons/program-options"
  );
  return res.names;
}

export async function fetchVoiceoverProgramLinkApi(query: {
  name: string;
  formType: string;
  cheerSubtype?: string | null;
  danceSubtype?: string | null;
}): Promise<VoiceoverProgramLink> {
  const qs = new URLSearchParams({ name: query.name, form_type: query.formType });
  if (query.cheerSubtype) qs.set("cheer_form_subtype", query.cheerSubtype);
  if (query.danceSubtype) qs.set("dance_form_subtype", query.danceSubtype);
  const res = await apiClient.get<{
    order_id: string | null;
    mtd_id: string | null;
    team_name: string | null;
    contact_name: string | null;
  }>(`/api/payroll-addons/program-match?${qs}`);
  return {
    orderId: res.order_id,
    mtdId: res.mtd_id,
    teamName: res.team_name,
    contactName: res.contact_name,
  };
}
