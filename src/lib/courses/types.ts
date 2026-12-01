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

export interface TrackSummary {
	key: string;
	label: string;
	courses: string[];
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
	offered_terms: string[];
	standing_note: string;
	enforced_raw: string;
	advisory_raw: string;
	enforced: PrereqExpr | null;
	advisory: PrereqExpr | null;
	enforced_text: string;
	advisory_text: string;
	unlocks: string[];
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
	offered_terms: string[];
	standing_note: string;
	status: 'eligible' | 'eligible_with_coreq';
	needed_coreqs: string[];
}

export interface FlowchartRequest {
	program?: string | null;
	mode: FlowchartMode;
	track?: string | null;
	course?: string | null;
	courses?: string[];
	custom_title?: string | null;
	custom_prereqs?: Record<string, CustomPrereqLink[]>;
	completed?: string[];
	in_progress?: string[];
	include_advisory?: boolean;
	include_unlocks?: boolean;
	max_depth?: number | null;
	direction?: FlowchartDirection;
	include_legend?: boolean;
	group_by_category?: boolean;
	highlight_progress?: boolean;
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
}

export interface BootstrapResponse {
	default_program: string;
	programs: ProgramDefinition[];
	program: ProgramDefinition;
	terms: TermSummary[];
	subjects: string[];
	categories: CategorySummary[];
	mde_courses: string[];
	tracks: TrackSummary[];
	sync_meta: Record<string, unknown>;
	courses: Array<{
		code: string;
		title: string;
		credits: string;
		category_key: string | null;
		style_class: string;
		is_mde: boolean;
		offered_terms: string[];
	}>;
}
