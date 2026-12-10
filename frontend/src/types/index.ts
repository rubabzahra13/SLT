export type PriceCompliance = "compliant" | "non-compliant";

export type OrderViewRangeFilter =
  | "all"
  | "need_to_be_scheduled"
  | "new_orders"
  | "assigned"
  | "not_assigned"
  | "reassign_leave"
  | "reassign_rush"
  | "reassigned"
  | "waiting_for_data"
  | "flagged";

/** Orders board source: customer form vs admin New Order. */
export type OrderSourceFilter = "both" | "form" | "manual";

export type EditorRequest = "FA" | "NA" | string;

export type MTDRecord = {
  id: string;
  legacyId?: string;
  uuid?: string;
  orderId?: string | null;
  section: string;
  assignedProducer: string | null;
  category: string;
  editorRequest: EditorRequest;
  contactName: string;
  editorInitials: string;
  programName: string;
  /** Cheer/Dance Magento team name — searchable on Orders. */
  teamName?: string;
  package: string;
  musicTheme: string;
  price: number;
  priceCompliance: PriceCompliance;
  invoice: string;
  mixStartDate: string;
  /** Target completion date for the mix */
  mixEndDate?: string;
  /** What production is waiting on (in-progress board) */
  waitingOn?: string | null;
  /** Admin CS status (HAVE CS / NEED CS) → received_eight_count_sheet. */
  eightCountSheet: string;
  /** Form intent: will customer send/use 8-count sheets? (Yes/No): not collection status. */
  sendingEightCountSheets?: string;
  /** @deprecated alias of sendingEightCountSheets */
  usingEightCountSheets?: string;
  haveSongs: string;
  needsAttention: boolean;
  status: "active" | "outsourced" | "needs_attention" | "completed";
  recordStatus?: MTDRecordStatus;
  /** Completed mixes moved off the MTD board into payroll */
  inPayroll?: boolean;
  /** Marked Paid: archived out of active payroll view */
  paidAt?: string | null;
  /** Explicitly moved from Orders staging to MTD */
  inMTD?: boolean;
  /** Explicitly moved from MTD back to Orders staging for reassignment */
  isReassigned?: boolean;
  /** When the customer missing-data email was last sent (ISO timestamp) */
  missingDataEmailSentAt?: string | null;
  /** When the producer/editor order email was last sent (ISO timestamp) */
  producerEmailSentAt?: string | null;
  /** Producer key/name the last producer email was sent to */
  producerEmailSentTo?: string | null;
  collectionStates?: Record<string, boolean>;
  orderStatus?: string;
  routineNotes?: string;
  timeLengthOfMix?: string;
  songListSuggestions?: string;
  /** School Anthem / Marching Band instrumentation text for Song/Notes pills. */
  instrumentationNotes?: string;
  /** School Anthem Magento Lyrical Notes. */
  lyricalNotes?: string;
  customVoiceovers?: string;
  musicAffiliate?: string;
  completedAt?: string;
  hasExtend8ctAddon?: boolean;
  hasProcessing8ctSheetsAddon?: boolean;
  hasTraditionalVoiceover?: boolean;
  hasThemedVoiceover?: boolean;
  danceVoiceover?: "25" | "75" | "100" | null;
  cheerVoiceover20?: boolean;
  cheerVoiceover40?: boolean;
  rushFeeOption?: "none" | "single" | "double" | string | null;
  rushFeeQuantity?: number;
  rushFeeCompensationRate?: number | null;
  extraSongsQuantity?: number;
  extraSongEditingTimeQuantity?: number;
  hasSheetMusicAdd?: boolean;
  hasAddVocals?: boolean;
  isRushOrder?: "yes" | "no" | boolean | string;
  /** Sports Ent Magento client rush answer (synced onto staging/MTD rows). */
  clientRequestedRushOrder?: "yes" | "no" | boolean | string;
  couponCode?: string;
  /** Board display cache: payout/system/rate SoT is Orders. */
  finalCustomerPrice?: number | null;
  finalPayrollPrice?: number | null;
  finalCustomerPriceOverridden?: boolean;
  manualPayoutInput?: number | null;
  formType?: OrderFormType;
  cheerFormSubtype?: CheerFormSubtype;
  danceFormSubtype?: DanceFormSubtype;
  varsityVirocCustomer?: "Yes" | "No";
  isManualScheduleEntry?: boolean;
  /** Copied from linked order for Source · Form classification. */
  mergedFormOrderId?: string | null;
  manualOverlapSnapshot?: Record<string, unknown> | null;
  /** Order intake time (preferred) or MTD row created_at — board Timestamp. */
  createdAt?: string | null;
  /** Server version for live sync / merge (ISO). */
  updatedAt?: string | null;
};

export type Weekday =
  | "sun"
  | "mon"
  | "tue"
  | "wed"
  | "thu"
  | "fri"
  | "sat";

export type ProducerTimeOff = {
  id: string;
  /** Inclusive start YYYY-MM-DD */
  startDate: string;
  /** Inclusive end YYYY-MM-DD (same as start for a single day) */
  endDate: string;
  type: "holiday" | "personal";
  reason: string;
};

export type ProducerCompensationModel =
  | "percentage_of_payroll_base"
  | "hourly_manual"
  | "not_paid_for_mixing"
  | null;

export type Producer = {
  id: string;
  /** Same as id (UUID); kept for callers that still read uuid. */
  uuid?: string;
  name: string;
  initials: string;
  email: string;
  /**
   * The producer's full list of supported categories.
   * Use this for all assignment and eligibility checks.
   */
  categories: string[];
  avatar: string;
  color?: string;
  /** Display count for Producers cards; not used for live schedule logic. */
  mixesThisWeek: number;
  /**
   * Computed at runtime by schedule enrichment: not stored in DB.
   * Prefer `calculateProducerNextOpening` / enrich helpers.
   */
  nextAvailable?: string;
  /** Computed at runtime by schedule enrichment: not stored in DB. */
  status?: "available" | "limited" | "unavailable";
  /** Days of the week this producer normally works */
  workDays: Weekday[];
  /** Named leave windows on working days */
  timeOff: ProducerTimeOff[];
  /** Max mixes per working day; null = no limit (default) */
  maxMixesPerDay: number | null;
  /** Max producer payroll cost per day; null = no limit (default) */
  maxProducerCostPerDay: number | null;
  /** One-off extra work days (YYYY-MM-DD), outside regular workDays */
  extraDays: string[];
  compensationModel?: ProducerCompensationModel;
  ratesByCategory?: Record<string, number> | null;
  danceVoiceoverRate?: number | null;
  cheerVoiceoverRate?: number | null;
  rushFeeRate?: number | null;
  /** When the producer was first created (ISO timestamp from server). */
  createdAt?: string | null;
  /** Server version for optimistic concurrency / live sync. */
  updatedAt?: string | null;
};

export const WEEKDAYS: { id: Weekday; label: string; short: string }[] = [
  { id: "sun", label: "Sunday", short: "Sun" },
  { id: "mon", label: "Monday", short: "Mon" },
  { id: "tue", label: "Tuesday", short: "Tue" },
  { id: "wed", label: "Wednesday", short: "Wed" },
  { id: "thu", label: "Thursday", short: "Thu" },
  { id: "fri", label: "Friday", short: "Fri" },
  { id: "sat", label: "Saturday", short: "Sat" },
];

export const DEFAULT_WORK_DAYS: Weekday[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
];

/**
 * The 11 canonical producer categories used for assignment eligibility.
 * These are the values stored in Producer.categories[].
 */
export const PRODUCER_CATEGORIES = [
  "All-Star Cheer",
  "School Cheer",
  "Youth Rec Cheer",
  "Pom",
  "Hip Hop",
  "Team Performance / Variety",
  "Gameday",
  "Jazz / Kick",
  "Marching Band",
  "Sports Entertainment",
  "School Anthem",
] as const;

export type ProducerCategory = (typeof PRODUCER_CATEGORIES)[number];

export type OrderFormType =
  | "school-all-star-cheer"
  | "school-all-star-dance"
  | "marching-band"
  | "sports-entertainment"
  | "school-anthem";

/** Form menu selection: a concrete form, or all forms + subtypes. */
export type OrderFormTypeFilter = "all" | OrderFormType;

export const ORDER_FORM_TABS: { id: OrderFormType; label: string }[] = [
  { id: "school-all-star-cheer", label: "School/All Star Cheer" },
  { id: "school-all-star-dance", label: "School/All Star Dance" },
  { id: "marching-band", label: "Marching Band" },
  { id: "sports-entertainment", label: "Sports Entertainment" },
  { id: "school-anthem", label: "School Anthem" },
];

/** Orders Form menu: All forms first, then each concrete form. */
export const ORDER_FORM_TABS_WITH_ALL: {
  id: OrderFormTypeFilter;
  label: string;
}[] = [{ id: "all", label: "All forms" }, ...ORDER_FORM_TABS];

/**
 * Flagged Orders only covers forms that have a Music Affiliate field.
 * Youth Rec / Marching Band / Sports Entertainment / School Anthem are excluded.
 */
export const AFFILIATE_FLAG_FORM_TABS: { id: OrderFormType; label: string }[] =
  ORDER_FORM_TABS.filter(
    (t) =>
      t.id === "school-all-star-cheer" || t.id === "school-all-star-dance"
  );

/**
 * Forms where admins create New Order manuals and use Match Orders.
 * Sports Entertainment + School Anthem are Magento-only (no manual create / match).
 */
export const MANUAL_MATCH_FORM_TABS: {
  id: OrderFormType;
  label: string;
}[] = ORDER_FORM_TABS.filter(
  (t) => t.id !== "sports-entertainment" && t.id !== "school-anthem"
);

export function supportsManualMatchForm(formType: OrderFormType): boolean {
  return MANUAL_MATCH_FORM_TABS.some((t) => t.id === formType);
}

export type CheerFormSubtype =
  | "all-star-cheer"
  | "school-cheer-viroc-yes"
  | "school-cheer-viroc-no"
  | "youth-rec-cheer";

export type CheerFormSubtypeFilter = "all" | CheerFormSubtype;

export const CHEER_FORM_SUBTABS: { id: CheerFormSubtype; label: string }[] = [
  { id: "all-star-cheer", label: "All Star Cheer" },
  { id: "school-cheer-viroc-yes", label: "VIROC" },
  { id: "school-cheer-viroc-no", label: "School Cheer" },
  { id: "youth-rec-cheer", label: "Youth Rec Cheer" },
];

/** Cheer subtypes that have a Music Affiliate SoftSelect (Flagged Orders). */
export const AFFILIATE_FLAG_CHEER_SUBTABS: {
  id: CheerFormSubtype;
  label: string;
}[] = CHEER_FORM_SUBTABS.filter((t) => t.id !== "youth-rec-cheer");

export const CHEER_FORM_SUBTABS_WITH_ALL: { id: CheerFormSubtypeFilter; label: string }[] = [
  ...CHEER_FORM_SUBTABS,
];

export type DanceFormSubtype =
  | "pom"
  | "hip-hop"
  | "team-performance-variety"
  | "gameday"
  | "jazz-kick";

export type DanceFormSubtypeFilter = "all" | DanceFormSubtype;

export const DANCE_FORM_SUBTABS: { id: DanceFormSubtype; label: string }[] = [
  { id: "pom", label: "POM" },
  { id: "hip-hop", label: "Hip Hop" },
  { id: "team-performance-variety", label: "Team Performance & Variety" },
  { id: "gameday", label: "Gameday" },
  { id: "jazz-kick", label: "Jazz/Kick" },
];

export const DANCE_FORM_SUBTABS_WITH_ALL: { id: DanceFormSubtypeFilter; label: string }[] = [
  ...DANCE_FORM_SUBTABS,
];

export type BaseOrderAdminFields = {
  id: string;
  legacyId?: string;
  uuid?: string;
  mtdId?: string;
  customerName: string;
  contactName: string;
  programName: string;
  category: string;
  package: string;
  musicTheme: string;
  editorRequest: EditorRequest;
  requestedProducer: string;
  assignedProducer?: string | null;
  price: number;
  priceCompliance?: PriceCompliance;
  status: "new" | "active" | "needs_attention" | "completed" | "in_mtd";
  /** Server past/history flag — completed board rows also count as past. */
  isPastOrder?: boolean;
  createdAt: string;
  completedAt?: string | null;
  needsAttention: boolean;
  attentionReason: string | null;
  isReassigned?: boolean;
  missingDataEmailSentAt?: string | null;
  producerEmailSentAt?: string | null;
  producerEmailSentTo?: string | null;
  collectionStates?: Record<string, boolean>;
  eightCountSheet?: string;
  haveSongs?: string;
  invoice?: string;
  mixStartDate?: string;
  mixEndDate?: string;
  hasRallyMix?: boolean;
  hasExtend8ctAddon?: boolean;
  hasProcessing8ctSheetsAddon?: boolean;
  hasTraditionalVoiceover?: boolean;
  hasThemedVoiceover?: boolean;
  danceVoiceover?: "25" | "75" | "100" | null;
  cheerVoiceover20?: boolean;
  cheerVoiceover40?: boolean;
  rushFeeOption?: "none" | "single" | "double" | string | null;
  rushFeeQuantity?: number;
  rushFeeCompensationRate?: number | null;
  extraSongsQuantity?: number;
  extraSongEditingTimeQuantity?: number;
  hasSheetMusicAdd?: boolean;
  hasAddVocals?: boolean;
  isRushOrder?: "yes" | "no" | boolean | string;
  systemCalculatedCustomerPrice?: number | null;
  finalCustomerPrice?: number | null;
  finalPayrollPrice?: number | null;
  finalCustomerPriceOverridden?: boolean;
  pricingBreakdown?: any;
  rateUsed?: number | null;
  rateSource?: string | null;
  producerPayout?: number | null;
  manualPayoutInput?: number | null;
};

/** All-Star Cheer (all-star-cheer) customer-submitted fields */
export type AllStarCheerCustomerFields = {
  gymName: string;
  gymBillingAddress: string;
  gymBillingAddressLine2?: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  teamName: string;
  division: string;
  teamCoedAllGirl: string;
  teamColors: string;
  numberOfCopies: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  requestedEditor: string;
  packageType: string;
  timeLengthOfMix: string;
  musicAffiliate: string;
  sendingEightCountSheets: string;
  songListSuggestions: string;
  routineNotes: string;
  couponCode: string;
  howDidYouFindOut: string;
};

/** School Cheer, VIROC Yes (school-cheer-viroc-yes) customer-submitted fields */
export type SchoolCheerVirocYesCustomerFields = {
  varsityVirocCustomer: "Yes";
  schoolName: string;
  schoolBillingAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  mascot: string;
  division: string;
  teamCoedAllGirl: string;
  teamColors: string;
  numberOfCopies: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  virocChoreographerName: string;
  virocChoreographerEmail: string;
  requestedEditor: string;
  packageType: string;
  timeLengthOfMix: string;
  splitOrNoSplit: string;
  musicAffiliate: string;
  sendingEightCountSheets: string;
  songListSuggestions: string;
  routineNotes: string;
  couponCode: string;
  howDidYouFindOut: string;
};

/** School Cheer, VIROC No (school-cheer-viroc-no) customer-submitted fields */
export type SchoolCheerVirocNoCustomerFields = {
  varsityVirocCustomer: "No";
  schoolName: string;
  schoolBillingAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  mascot: string;
  division: string;
  teamCoedAllGirl: string;
  teamColors: string;
  numberOfCopies: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  requestedEditor: string;
  packageType: string;
  timeLengthOfMix: string;
  splitOrNoSplit: string;
  musicAffiliate: string;
  sendingEightCountSheets: string;
  songListSuggestions: string;
  routineNotes: string;
  couponCode: string;
  howDidYouFindOut: string;
};

/** Youth Rec Cheer (youth-rec-cheer) customer-submitted fields */
export type YouthRecCheerCustomerFields = {
  schoolProgramName: string;
  teamName: string;
  youthRecColors: string;
  youthRecBillingAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  coachContactFullName: string;
  coachEmailAddress: string;
  coachPhone: string;
  /** Youth Rec Magento contact-phone (field 69). Not coach Phone #. */
  contactPhoneForYouthRecCheer: string;
  /** @deprecated alias of billingPersonEmail (Youth Rec Magento label). */
  youthRecExtraEmailAddress: string;
  /** @deprecated alias of billingPersonEmail */
  emailAddress: string;
  packageType: string;
  timeLengthOfMix: string;
  splitOrNoSplit: string;
  numberOfCopies: string;
  sendingEightCountSheets: string;
  /** @deprecated alias of sendingEightCountSheets */
  usingEightCountSheets: string;
  songListSuggestions: string;
  routineNotes: string;
  couponCode: string;
  howDidYouFindOut: string;
};

/** POM (pom) customer-submitted fields */
export type PomCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  divisionOfTeam: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  numberOfCopies: string;
  packageType: string;
  requestedEditor: string;
  timeLengthOfMix: string;
  musicAffiliate: string;
  powerMusicCovers: string;
  unleashTheBeatsCovers: string;
  routineNotes: string;
  customVoiceovers: "yes" | "no" | string;
  voiceoverScript: string;
  pronunciationGuidance: string;
  couponCode: string;
};

/** Hip Hop (hip-hop) customer-submitted fields */
export type HipHopCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  divisionOfTeam: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  numberOfCopies: string;
  packageType: string;
  requestedEditor: string;
  timeLengthOfMix: string;
  musicAffiliate: string;
  powerMusicCovers: string;
  unleashTheBeatsCovers: string;
  routineNotes: string;
  customVoiceovers: "yes" | "no" | string;
  voiceoverScript: string;
  pronunciationGuidance: string;
  couponCode: string;
};

/** Team Performance & Variety (team-performance-variety) customer-submitted fields */
export type TeamPerformanceVarietyCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  numberOfCopies: string;
  divisionOfTeam: string;
  style: string;
  requestedEditor: string;
  packageType: string;
  timeLengthOfMix: string;
  musicAffiliate: string;
  powerMusicCovers: string;
  unleashTheBeatsCovers: string;
  routineNotes: string;
  customVoiceovers: "yes" | "no" | string;
  voiceoverScript: string;
  pronunciationGuidance: string;
  couponCode: string;
};

/** Gameday (gameday) customer-submitted fields (no Division of Team, no generic Style field) */
export type GamedayCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  numberOfCopies: string;
  packageType: string;
  styleOfGamedayMix: string;
  timeLengthOfMix: string;
  requestedEditor: string;
  musicAffiliate: string;
  powerMusicCovers: string;
  unleashTheBeatsCovers: string;
  routineNotes: string;
  customVoiceovers: "yes" | "no" | string;
  voiceoverScript: string;
  pronunciationGuidance: string;
  couponCode: string;
};

/** Jazz/Kick (jazz-kick) customer-submitted fields */
export type JazzKickCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  choreographerName: string;
  choreographerEmail: string;
  numberOfCopies: string;
  divisionOfTeam: string;
  style: string;
  requestedEditor: string;
  packageType: string;
  timeLengthOfMix: string;
  licensingRequired: "yes" | "no" | string;
  musicAffiliate: string;
  powerMusicCovers: string;
  unleashTheBeatsCovers: string;
  routineNotes: string;
  customVoiceovers: "yes" | "no" | string;
  voiceoverScript: string;
  pronunciationGuidance: string;
  couponCode: string;
};

/** Marching Band (marching-band) customer-submitted fields (no subtype) */
export type MarchingBandCustomerFields = {
  schoolProgramName: string;
  schoolGymAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  coachName: string;
  coachPhone: string;
  coachEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  packageType: string;
  timeLengthOfMix: string;
  instrumentationNotes: string;
  lyricalNotes: string;
};

/** Sports Entertainment (sports-entertainment) customer-submitted fields (no subtype) */
export type SportsEntertainmentCustomerFields = {
  organizationName: string;
  organizationBillingAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  musicContactName: string;
  musicContactPhone: string;
  musicContactEmail: string;
  billingContactName: string;
  billingContactEmail: string;
  packageType: string;
  /** Magento client-requested due date: not admin mix_end_date. */
  clientRequestedMixDueDate: string;
  /** Magento client rush Yes/No: not admin is_rush_order. */
  clientRequestedRushOrder: "yes" | "no" | boolean | string;
  timeLengthOfMix: string;
  customerSongs: string;
  additionalNotes: string;
};

/** School Anthems (school-anthem) customer-submitted fields (no subtype) */
export type SchoolAnthemCustomerFields = {
  schoolOrganizationName: string;
  schoolBillingAddress: string;
  city: string;
  stateProvince: string;
  zipPostalCode: string;
  country: string;
  musicContactName: string;
  musicContactPhone: string;
  musicContactEmail: string;
  billingPersonName: string;
  billingPersonEmail: string;
  mascot: string;
  schoolProgramColors: string;
  nicknames: string;
  vocalsPreference: string;
  /** Magento "Instrumental Style Preference": same DB col as marching band notes. */
  instrumentationNotes: string;
  lyricalNotes: string;
  couponCode: string;
};

export type AllStarCheerOrder = BaseOrderAdminFields &
  AllStarCheerCustomerFields & {
    formType: "school-all-star-cheer";
    cheerFormSubtype: "all-star-cheer";
  };

export type SchoolCheerVirocYesOrder = BaseOrderAdminFields &
  SchoolCheerVirocYesCustomerFields & {
    formType: "school-all-star-cheer";
    cheerFormSubtype: "school-cheer-viroc-yes";
  };

export type SchoolCheerVirocNoOrder = BaseOrderAdminFields &
  SchoolCheerVirocNoCustomerFields & {
    formType: "school-all-star-cheer";
    cheerFormSubtype: "school-cheer-viroc-no";
  };

export type YouthRecCheerOrder = BaseOrderAdminFields &
  YouthRecCheerCustomerFields & {
    formType: "school-all-star-cheer";
    cheerFormSubtype: "youth-rec-cheer";
  };

export type CheerOrder =
  | AllStarCheerOrder
  | SchoolCheerVirocYesOrder
  | SchoolCheerVirocNoOrder
  | YouthRecCheerOrder;

export type PomOrder = BaseOrderAdminFields &
  PomCustomerFields & {
    formType: "school-all-star-dance";
    danceFormSubtype: "pom";
  };

export type HipHopOrder = BaseOrderAdminFields &
  HipHopCustomerFields & {
    formType: "school-all-star-dance";
    danceFormSubtype: "hip-hop";
  };

export type TeamPerformanceVarietyOrder = BaseOrderAdminFields &
  TeamPerformanceVarietyCustomerFields & {
    formType: "school-all-star-dance";
    danceFormSubtype: "team-performance-variety";
  };

export type GamedayOrder = BaseOrderAdminFields &
  GamedayCustomerFields & {
    formType: "school-all-star-dance";
    danceFormSubtype: "gameday";
  };

export type JazzKickOrder = BaseOrderAdminFields &
  JazzKickCustomerFields & {
    formType: "school-all-star-dance";
    danceFormSubtype: "jazz-kick";
  };

export type DanceOrder =
  | PomOrder
  | HipHopOrder
  | TeamPerformanceVarietyOrder
  | GamedayOrder
  | JazzKickOrder;

export type MarchingBandOrder = BaseOrderAdminFields &
  MarchingBandCustomerFields & {
    formType: "marching-band";
  };

export type SportsEntertainmentOrder = BaseOrderAdminFields &
  SportsEntertainmentCustomerFields & {
    formType: "sports-entertainment";
  };

export type SchoolAnthemOrder = BaseOrderAdminFields &
  SchoolAnthemCustomerFields & {
    formType: "school-anthem";
  };

export type Order = {
  id: string;
  legacyId?: string;
  uuid?: string;
  mtdId?: string;
  formType: OrderFormType;
  /** Cheer sub-form when formType is school-all-star-cheer */
  cheerFormSubtype?: CheerFormSubtype;
  /** Dance sub-form when formType is school-all-star-dance */
  danceFormSubtype?: DanceFormSubtype;
  varsityVirocCustomer?: "Yes" | "No";
  /** Add-on indicators */
  hasRallyMix?: boolean;
  hasExtend8ctAddon?: boolean;
  hasProcessing8ctSheetsAddon?: boolean;
  hasTraditionalVoiceover?: boolean;
  hasThemedVoiceover?: boolean;
  danceVoiceover?: "25" | "75" | "100" | null;
  cheerVoiceover20?: boolean;
  cheerVoiceover40?: boolean;
  rushFeeOption?: "none" | "single" | "double" | string | null;
  rushFeeQuantity?: number;
  rushFeeCompensationRate?: number | null;
  extraSongsQuantity?: number;
  extraSongEditingTimeQuantity?: number;
  hasSheetMusicAdd?: boolean;
  hasAddVocals?: boolean;
  isRushOrder?: "yes" | "no" | boolean | string;
  instrumentationNotes?: string;
  lyricalNotes?: string;
  organizationName?: string;
  musicContactName?: string;
  musicContactPhone?: string;
  musicContactEmail?: string;
  billingContactName?: string;
  billingContactEmail?: string;
  customerSongs?: string;
  additionalNotes?: string;
  schoolOrganizationName?: string;
  schoolProgramColors?: string;
  nicknames?: string;
  vocalsPreference?: string;
  /** Alias of instrumentationNotes (School Anthem Magento label). */
  instrumentalStylePreference?: string;
  /** POM order form: school / program */
  schoolProgramName?: string;
  schoolAddress?: string;
  schoolGymAddress?: string;
  city?: string;
  stateProvince?: string;
  zipPostalCode?: string;
  country?: string;
  division?: string;
  divisionOfTeam?: string;
  style?: string;
  styleOfGamedayMix?: string;
  licensingRequired?: "yes" | "no" | string;
  voiceoverScript?: string;
  pronunciationGuidance?: string;
  /** Contact */
  coachName?: string;
  coachPhone?: string;
  /** Youth Rec Magento contact-phone (orders.contact_phone_for_youth_rec_cheer). */
  contactPhoneForYouthRecCheer?: string;
  coachEmail?: string;
  billingPersonName?: string;
  billingPersonEmail?: string;
  choreographerName?: string;
  choreographerEmail?: string;
  /** Mix */
  numberOfCopies?: string;
  packageType?: string;
  requestedEditor?: string;
  timeLengthOfMix?: string;
  musicAffiliate?: string;
  powerMusicCovers?: string;
  unleashTheBeatsCovers?: string;
  routineNotes?: string;
  customVoiceovers?: string;
  /** All Star Cheer */
  gymName?: string;
  gymBillingAddress?: string;
  gymBillingAddressLine2?: string;
  teamName?: string;
  teamCoedAllGirl?: string;
  teamColors?: string;
  /** School Cheer */
  schoolName?: string;
  schoolBillingAddress?: string;
  mascot?: string;
  splitOrNoSplit?: string;
  virocChoreographerName?: string;
  virocChoreographerEmail?: string;
  /** Youth Rec Cheer ("Colors" Magento field) */
  youthRecColors?: string;
  /** Youth Rec Cheer "Billing Address" */
  youthRecBillingAddress?: string;
  /** Sports Entertainment "Organization's Billing Address" */
  organizationBillingAddress?: string;
  coachContactFullName?: string;
  coachEmailAddress?: string;
  /** @deprecated alias of billingPersonEmail (Youth Rec Magento label). */
  youthRecExtraEmailAddress?: string;
  /** @deprecated alias of billingPersonEmail */
  emailAddress?: string;
  /** Shared cheer fields */
  sendingEightCountSheets?: string;
  /** @deprecated alias of sendingEightCountSheets */
  usingEightCountSheets?: string;
  songListSuggestions?: string;
  couponCode?: string;
  howDidYouFindOut?: string;
  /** Legacy / MTD bridge fields */
  customerName: string;
  contactName: string;
  programName: string;
  category: string;
  package: string;
  musicTheme: string;
  editorRequest: EditorRequest;
  requestedProducer: string;
  assignedProducer?: string | null;
  price: number;
  priceCompliance?: PriceCompliance;
  status: "new" | "active" | "needs_attention" | "completed" | "in_mtd";
  /** Server past/history flag — completed board rows also count as past. */
  isPastOrder?: boolean;
  createdAt: string;
  /** Server/optimistic version for live sync merge (reassign vs assign). */
  updatedAt?: string | null;
  completedAt?: string | null;
  needsAttention: boolean;
  attentionReason: string | null;
  systemCalculatedCustomerPrice?: number | null;
  finalCustomerPrice?: number | null;
  finalPayrollPrice?: number | null;
  finalCustomerPriceOverridden?: boolean;
  pricingBreakdown?: any;
  rateUsed?: number | null;
  rateSource?: string | null;
  producerPayout?: number | null;
  manualPayoutInput?: number | null;
  isReassigned?: boolean;
  /** Admin New Order (not a customer form submission). */
  isManualEntry?: boolean;
  /** Manual order absorbed a matching form submission (form order id). */
  mergedFormOrderId?: string | null;
  /** Form order was merged into this manual order id (hidden from Orders board). */
  mergedIntoManualOrderId?: string | null;
  /**
   * Frozen pre-form manual values when a Magento form matched this slot.
   * Shown under fields as "Manually added data"; restored on Split. Never rewritten by later edits.
   */
  manualOverlapSnapshot?: Record<string, unknown> | null;
  /** After admin Split: do not auto-absorb by program-name similarity. */
  suppressManualFormMerge?: boolean;
  /**
   * Cheer form multi-affiliate checkbox accident:
   * open = held on Flagged page; resolved = affiliate chosen, can move to Orders;
   * released = normal Orders board.
   */
  affiliateFlagStatus?: "open" | "resolved" | "released" | null;
  /** Original multi-select music affiliate string from the form. */
  musicAffiliateSelections?: string | null;
  collectionStates?: Record<string, boolean>;
  orderStatus?: string;
  eightCountSheet?: string;
  haveSongs?: string;
  /** Optional invoice # (also stored on MTD; keep in sync when set). */
  invoice?: string;
  mixStartDate?: string;
  mixEndDate?: string;
  /** Sports Ent Magento client-requested due date (DB: client_requested_mix_due_date). */
  clientRequestedMixDueDate?: string;
  /** Sports Ent Magento client rush answer (DB: client_requested_rush_order). */
  clientRequestedRushOrder?: "yes" | "no" | boolean | string;
  missingDataEmailSentAt?: string | null;
  producerEmailSentAt?: string | null;
  producerEmailSentTo?: string | null;
};

export type ScheduleEntry = {
  producer: string;
  day: string;
  status: "mix" | "available" | "off";
  count: number;
};

/**
 * All possible statuses for a producer schedule cell.
 * "capacity" = either or both daily limits (mixes / cost) are ≥ 80% and < 99% (Reaching limit).
 * "limit_full" = at/over daily mix or cost cap, or ≥ 99% of either limit.
 */
export type ScheduleCellStatus =
  | "available"
  | "mix"
  | "off"
  | "capacity"
  | "limit_full"
  | "nonwork";

/**
 * Bell inbox only: flagged multi-affiliate holds, suggested Magento↔manual
 * matches, producer leave starting tomorrow, daily Limit full, and Gmail
 * connect/disconnect. Transient UX feedback uses AppAlert (toast), not the bell.
 */
export type AppNotificationType =
  | "new_order"
  | "flagged_order"
  | "match_suggestion"
  | "leave_tomorrow"
  | "limit_full"
  | "assignment"
  | "gmail_connected"
  | "gmail_disconnected";

export type AppNotification = {
  id: string;
  type: AppNotificationType;
  title: string;
  message: string;
  href?: string;
  read: boolean;
  createdAt: string;
  /** Session dedupe key (leave / limit full). */
  dedupeKey?: string;
};

export type AppAlertTone = "info" | "success" | "warning" | "error";

/** Ephemeral toast: not stored in the notification bell. */
export type AppAlert = {
  id: string;
  tone: AppAlertTone;
  title: string;
  message: string;
  href?: string;
  createdAt: string;
};

export type DiscountCode = {
  id: string;
  /** Configured coupon code (stored uppercase for matching) */
  code: string;
};

export type AppData = {
  mtdRecords: MTDRecord[];
  producers: Producer[];
  discountCodes: DiscountCode[];
  orders: Order[];
  pastOrders: Order[];
  schedule: ScheduleEntry[];
  stats: {
    newOrders: number;
    needsAttention: number;
    activeMixes: number;
    outsourced: number;
  };
};

export type OrderTab = "active" | "all" | "past";

export const EDITOR_REQUEST_OPTIONS = ["FA", "NA"] as const;

export const EIGHT_CS_OPTIONS = [
  "HAVE CS",
  "HAVE CS & VIDEO",
  "NEED CS",
  "NEED ORDER FORM & CS",
  "NEED ORDER FORM, CS, & VIDEO",
] as const;

export const SONGS_OPTIONS = ["HAVE", "NEED SONGS", "NEED NOTES", "NO"] as const;

export const MTD_RECORD_STATUS_OPTIONS = [
  "Ongoing",
  "Completed",
  "Outsourced",
] as const;

export type MTDRecordStatus = (typeof MTD_RECORD_STATUS_OPTIONS)[number];

export const EDITOR_NAMES = [
  "CM",
  "MS",
  "NC",
  "ANNE",
  "SS",
  "BV",
  "MM",
  "LAUREN",
  "WALTER",
  "SHELLY",
  "KENDALL",
  "JD",
  "G",
  "JM",
  "JOP",
  "R",
] as const;

export type PayrollAddon = {
  id: string;
  /** Voiceovers only: set once marked paid (Payroll Archive). */
  paidAt?: string | null;
  programName: string;
  contactName?: string | null;
  teamName?: string | null;
  orderId?: string | null;
  mtdId?: string | null;
  /** "Cheer" | "Dance" | form label for misc_adjustment */
  category: string;
  /** Orders form taxonomy — scopes voiceovers to one form/subtype tab. */
  formType?: OrderFormType | string | null;
  cheerFormSubtype?: string | null;
  danceFormSubtype?: string | null;
  /** "voiceover" | "rush_fee" | "misc_adjustment" */
  addonType: "voiceover" | "rush_fee" | "misc_adjustment";
  /**
   * Dollar amount. Rush fees: unitAmount × quantity (customer).
   * misc_adjustment: signed: positive adds to payroll, negative deducts.
   */
  amount: number;
  /** Rush fee quantity. Null on voiceover rows and legacy rush rows. */
  quantity?: number | null;
  /** Rush fee charged per unit. Null when only `amount` was stored. */
  unitAmount?: number | null;
  /**
   * Order-specific rush compensation override, as a fraction (0.93 = 93%).
   * Null means the assigned producer's rush fee rate is the default.
   */
  compensationRate?: number | null;
  compensationOverridden?: boolean;
  /** "predefined" | "manual" */
  rateSource: "predefined" | "manual";
  /** Required: which producer this payout goes to (voiceover producer). */
  producerId?: string | null;
  producerInitials?: string | null;
  /**
   * Whose original mix the voiceover was made for. Informational only.
   * Never used for payment, statements, or grouping. Null on older rows.
   */
  originalProducerId?: string | null;
  originalProducerInitials?: string | null;
  notes?: string | null;
  createdAt: string;
};


