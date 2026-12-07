export type PrereqExpr =
	| { type: 'course'; code: string; coreq: boolean }
	| { type: 'and'; children: PrereqExpr[] }
	| { type: 'or'; children: PrereqExpr[] };

export type CourseStatus =
	| 'completed'
	| 'in_progress'
	| 'eligible'
	| 'eligible_with_coreq'
	| 'locked';

export type FlowchartMode = 'full' | 'track' | 'course' | 'custom';
export type FlowchartDirection = 'TD' | 'LR' | 'TB' | 'BT' | 'RL';

export type RequirementRuleKind = 'required_all' | 'choose_n' | 'min_credits' | 'capstone';

export interface RequirementRule {
	id: string;
	label: string;
	kind: RequirementRuleKind;
	courses: string[];
	required_count?: number | null;
	required_credits?: number | null;
	min_grade?: string;
	note?: string;
	rollover_note?: string;
	concurrent_with?: string[];
}

export type CourseReasonKind =
	| 'required'
	| 'choose_n'
	| 'min_credits'
	| 'capstone'
	| 'track'
	| 'prereq_for'
	| 'advisory_for'
	| 'policy'
	| 'advisory_missing';

export type CourseNecessity =
	| 'strictly_required'
	| 'prereq_for_track'
	| 'requirement_pool'
	| 'senior_design_concurrent'
	| 'slot_satisfied'
	| 'advisory_only';

export interface CourseReason {
	kind: CourseReasonKind;
	badge: string;
	detail: string;
	satisfied?: boolean;
	satisfied_by?: string[];
	min_grade?: string;
	rollover_note?: string;
}

export interface AtlasStats {
	title?: string;
	credits?: string;
	description?: string;
	enforced_raw?: string;
	advisory_raw?: string;
	median_grade?: string;
	withdraw_rate?: number;
	workload_pct?: number;
	desire_to_take_pct?: number;
	understanding_pct?: number;
	expectations_pct?: number;
	increased_interest_pct?: number;
	major_take_pct?: Record<string, number>;
	yearly_enrollment?: number;
	total_students?: number;
	source?: string;
}

export interface SchoolSummary {
	code: string;
	name: string;
	subjects: string[];
}

export interface CompactCourseIndexEntry {
	/** Course code e.g. "EECS 281" */
	c: string;
	/** Title */
	t: string;
	/** Credits text */
	cr: string;
	/** School code e.g. "ENG", "LSA" */
	sc: string;
	/** Offered term badges e.g. ["FA26", "WN27"] */
	tm: string[];
	/** 1 if parsed prerequisites exist, else 0 */
	p: number;
	/** Lecture enrollment capacity */
	cap: number;
}

export interface ShardedProgramsPayload {
	schema_version: number;
	default_program: string;
	programs: ProgramDefinition[];
	terms: TermSummary[];
	schools: SchoolSummary[];
	subjects: string[];
	total_courses: number;
	sync_meta: Record<string, unknown>;
}

export type ImportanceTier = 'essential' | 'high' | 'moderate' | 'low';

export interface ImportanceFactor {
	label: string;
	points: number;
	max_points: number;
	detail: string;
}

export interface ImportanceScore {
	score: number;
	tier: ImportanceTier;
	tier_label: string;
	summary: string;
	factors: ImportanceFactor[];
}

export interface UnlockEntry {
	code: string;
	title: string;
	kind: 'enforced' | 'advisory';
	coreq: boolean;
	depth: number;
	via?: string[];
	status?: CourseStatus | null;
}

export interface CourseUnlocksBreakdown {
	track_key: string | null;
	track_label: string | null;
	in_track_direct: UnlockEntry[];
	in_track_transitive: UnlockEntry[];
	in_major_direct: UnlockEntry[];
	other_direct: string[];
}

export interface CourseProvenance {
	necessity: CourseNecessity;
	necessity_label: string;
	reasons: CourseReason[];
	importance?: ImportanceScore | null;
	unlocks_breakdown?: CourseUnlocksBreakdown;
}

export interface TermSummary {
	term_code: string;
	descr: string;
	short_descr: string;
	badge: string;
}

export interface CategorySummary {
	key: string;
	label: string;
	style_class: string;
	courses: string[];
	required_courses?: number | null;
	required_credits?: number | null;
}

export type TrackKind =
	| 'mandatory_concentration'
	| 'official_concentration'
	| 'official_submajor'
	| 'official_pathway'
	| 'official_track'
	| 'suggested_focus';

export interface TrackSummary {
	key: string;
	label: string;
	track_kind?: TrackKind;
	official_note?: string;
	courses: string[];
	course_notes?: Record<string, string>;
}

export interface ProgramDefinition {
	key: string;
	name: string;
	school: string;
	institution: string;
	total_credits: number;
	capstone_badge: string;
	categories: CategorySummary[];
	mde_courses: string[];
	tracks: TrackSummary[];
	requirement_rules?: RequirementRule[];
}

export interface CustomPrereqLink {
	code: string;
	kind: 'enforced' | 'advisory';
	coreq?: boolean;
}

export interface CourseData {
	code: string;
	title: string;
	credits: string;
	description: string;
	category_key: string | null;
	category_label: string | null;
	style_class: string;
	is_mde: boolean;
	school?: string;
	offered_terms: string[];
	cross_listed?: string[];
	historical_terms?: string[];
	offering_cadence?: string;
	prereq_flag?: string;
	standing_note: string;
	enrollment_capacity?: number;
	enrollment_total?: number;
	wait_total?: number;
	lecture_sections?: number;
	atlas_stats?: AtlasStats | null;
	enforced_raw: string;
	advisory_raw: string;
	enforced: PrereqExpr | null;
	advisory: PrereqExpr | null;
	enforced_text: string;
	advisory_text: string;
	unlocks: string[];
	unlocks_breakdown?: CourseUnlocksBreakdown;
}

export interface CatalogBundle {
	schema_version: number;
	default_program?: string;
	programs?: ProgramDefinition[];
	program: {
		key?: string;
		name: string;
		school?: string;
		institution: string;
		total_credits: number;
		capstone_badge?: string;
	};
	sync_meta: Record<string, unknown>;
	terms: TermSummary[];
	categories: CategorySummary[];
	mde_courses: string[];
	tracks: TrackSummary[];
	requirement_rules?: RequirementRule[];
	courses: Record<string, CourseData>;
}

export interface CourseProgress {
	code: string;
	status: CourseStatus;
	missing_enforced: string;
	needed_coreqs: string[];
}

export interface CategoryProgress {
	key: string;
	label: string;
	completed_courses: string[];
	in_progress_courses: string[];
	total_courses: number;
	completed_credits: number;
	target_note: string;
}

export interface RuleProgress {
	id: string;
	label: string;
	kind: RequirementRuleKind;
	completed_courses: string[];
	in_progress_courses: string[];
	completed_credits: number;
	projected_credits: number;
	required_count: number | null;
	required_credits: number | null;
	satisfied_now: boolean;
	satisfied_projected: boolean;
	status_text: string;
}

export interface DegreeProgressReport {
	completed: string[];
	in_progress: string[];
	credits_completed: number;
	credits_in_progress: number;
	total_degree_credits: number;
	core_electives_completed: number;
	core_electives_required: number;
	mde_completed: string[];
	senior_design_ready: boolean;
	categories: CategoryProgress[];
	rule_progress?: RuleProgress[];
	courses: Record<string, CourseProgress>;
}

export interface GraphCourseNode {
	id: string;
	kind: 'course';
	code: string;
	title: string;
	credits: string;
	category_key: string | null;
	category_label: string | null;
	style_class: string;
	is_mde: boolean;
	is_target: boolean;
	offered_terms: string[];
	standing_note: string;
	status: CourseStatus | null;
	missing_enforced: string;
	needed_coreqs: string[];
}

export interface GraphJunctionNode {
	id: string;
	kind: 'or' | 'and';
	label: string;
	style_class: string;
}

export type GraphNode = GraphCourseNode | GraphJunctionNode;

export interface GraphEdge {
	id: string;
	source: string;
	target: string;
	kind: 'enforced' | 'advisory';
	coreq: boolean;
}

export interface GraphSubgraph {
	id: string;
	label: string;
	node_ids: string[];
}

export interface GraphJson {
	title: string;
	direction: FlowchartDirection;
	target_courses: string[];
	subgraphs: GraphSubgraph[];
	nodes: GraphNode[];
	edges: GraphEdge[];
}

export interface EligibleNextCourse {
	code: string;
	title: string;
	credits: string;
	category_key: string | null;
	category_label: string | null;
	is_mde: boolean;
	school?: string;
	offered_terms: string[];
	cross_listed?: string[];
	historical_terms?: string[];
	offering_cadence?: string;
	prereq_flag?: string;
	standing_note: string;
	enrollment_capacity?: number;
	enrollment_total?: number;
	wait_total?: number;
	atlas_stats?: AtlasStats | null;
	status: 'eligible' | 'eligible_with_coreq';
	needed_coreqs: string[];
	necessity: CourseNecessity;
	necessity_label: string;
	reasons: CourseReason[];
	importance?: ImportanceScore | null;
	unlocks_in_track?: {
		track_label: string | null;
		direct: UnlockEntry[];
		transitive: UnlockEntry[];
	};
}

export interface FlowchartRequest {
	program?: string | null;
	mode: FlowchartMode;
	track?: string | null;
	course?: string | null;
	courses?: string[];
	custom_title?: string | null;
	custom_prereqs?: Record<string, CustomPrereqLink[]>;
	atlas_overrides?: Record<string, AtlasStats>;
	completed?: string[];
	in_progress?: string[];
	include_advisory?: boolean;
	include_unlocks?: boolean;
	max_depth?: number | null;
	direction?: FlowchartDirection;
	include_legend?: boolean;
	group_by_category?: boolean;
	highlight_progress?: boolean;
	assume_in_progress_pass?: boolean;
	only_eligible_next?: boolean;
	next_term?: string | null;
	theme?: 'light' | 'dark';
}

export interface FlowchartResponse {
	title: string;
	mermaid: string;
	graph: GraphJson;
	progress: DegreeProgressReport;
	eligible_next: EligibleNextCourse[];
	course_reasons: Record<string, CourseProvenance>;
}

export interface BootstrapResponse {
	default_program: string;
	programs: ProgramDefinition[];
	program: ProgramDefinition;
	terms: TermSummary[];
	schools: SchoolSummary[];
	subjects: string[];
	total_courses: number;
	categories: CategorySummary[];
	mde_courses: string[];
	tracks: TrackSummary[];
	sync_meta: Record<string, unknown>;
	courses: Array<{
		code: string;
		title: string;
		credits: string;
		school?: string;
		category_key: string | null;
		style_class: string;
		is_mde: boolean;
		offered_terms: string[];
	}>;
}

// ---------------------------------------------------------------------------
// 1.1 Multi-Semester 4-Year Roadmap Planner
// ---------------------------------------------------------------------------

export type SemesterSeason = 'FA' | 'WN' | 'SP' | 'SU';

export interface RoadmapSemester {
	/** Stable term identifier e.g. "FA26", "WN27", "SP27", "SU27" */
	id: string;
	/** Display label e.g. "Fall 2026" */
	label: string;
	season: SemesterSeason;
	year: number;
	courses: string[];
}

export type RoadmapIssueSeverity = 'error' | 'warning' | 'info';

export type RoadmapIssueKind =
	| 'prereq_order'
	| 'cadence_mismatch'
	| 'non_concurrency'
	| 'senior_design_concurrency'
	| 'sequential_capstone'
	| 'credit_overload'
	| 'credit_underload'
	| 'duplicate_course'
	| 'already_completed'
	| 'high_workload';

export interface RoadmapIssue {
	severity: RoadmapIssueSeverity;
	kind: RoadmapIssueKind;
	semester_id: string | null;
	course?: string;
	related_courses?: string[];
	message: string;
}

export interface RoadmapSemesterSummary {
	id: string;
	label: string;
	season: SemesterSeason;
	year: number;
	courses: string[];
	total_credits: number;
	avg_workload_pct: number | null;
	bottleneck_courses: string[];
	issues: RoadmapIssue[];
}

export interface RoadmapValidationReport {
	semesters: RoadmapSemesterSummary[];
	issues: RoadmapIssue[];
	error_count: number;
	warning_count: number;
	total_planned_credits: number;
	unique_planned_courses: string[];
	unplanned_target_courses: string[];
}

// ---------------------------------------------------------------------------
// 1.2 Dual Major, Minor & CoE Supplemental Studies
// ---------------------------------------------------------------------------

export type SecondaryProgramKind = 'minor' | 'supplemental_studies';

export interface SecondaryProgramDefinition {
	key: string;
	name: string;
	kind: SecondaryProgramKind;
	school: string;
	department: string;
	min_credits: number;
	min_grade: string;
	/** Maximum number of courses allowed to double-count with a primary major (null = department/college policy). */
	max_shared_with_major: number | null;
	/** Program keys that are officially ineligible to declare this credential. */
	excluded_majors: string[];
	official_source: string;
	policy_notes: string[];
	prerequisites: string[];
	requirement_rules: RequirementRule[];
}

export interface MinorsPayload {
	schema_version: number;
	programs: SecondaryProgramDefinition[];
}

export interface DualPolicyNotice {
	severity: 'error' | 'warning' | 'info';
	code: string;
	title: string;
	detail: string;
	affected_courses?: string[];
}

export interface DualProgramEvaluation {
	primary_key: string;
	primary_name: string;
	secondary_type: 'major' | 'minor' | 'supplemental_studies';
	secondary_key: string;
	secondary_name: string;
	secondary_school: string;
	secondary_min_credits: number;
	secondary_completed_credits: number;
	secondary_in_progress_credits: number;
	secondary_planned_credits: number;
	secondary_rules: RuleProgress[];
	/** Courses appearing in BOTH primary requirements/plan and secondary requirements. */
	overlapping_courses: string[];
	/** Courses already completed/in-progress/planned that count toward BOTH primary and secondary. */
	active_shared_courses: string[];
	/** Prerequisites shared by both programs. */
	shared_prerequisites: string[];
	/** Net additional unique courses needed solely for the secondary credential (excluding already satisfied/overlapping). */
	additional_courses_needed: string[];
	/** Net additional estimated credits beyond primary major. */
	estimated_extra_credits: number;
	max_shared_allowed: number | null;
	policies: DualPolicyNotice[];
}

// ---------------------------------------------------------------------------
// 1.3 Shareable Plan URLs & Optional Cloud Sync
// ---------------------------------------------------------------------------

export interface ShareablePlanPayload {
	/** Schema version (currently 1) */
	v: 1;
	/** Optional plan label */
	title?: string;
	program: string;
	mode: FlowchartMode;
	track?: string | null;
	course?: string | null;
	secondary?: { type: 'major' | 'minor' | 'supplemental_studies'; key: string } | null;
	completed: string[];
	in_progress: string[];
	custom_courses?: string[];
	custom_title?: string;
	custom_prereqs?: Record<string, CustomPrereqLink[]>;
	roadmap?: Array<{ id: string; label?: string; courses: string[] }>;
}

export interface SharedPlanRecord {
	id: string;
	title: string;
	plan: ShareablePlanPayload;
	created_at: number;
	updated_at: number;
	owner_id?: string | null;
	is_public: boolean;
}
