export type ZoomLevel = "day" | "week" | "month" | "quarter";

export type TaskType = "task" | "milestone";

export type DependencyType = "FS" | "SS" | "FF" | "SF";

export interface ProjectMetadata {
  id: string;
  title: string;
  subtitle?: string;
  logo?: string | null;
  defaultZoom?: ZoomLevel;
}

export interface ProjectSettings {
  workdays?: number[];
  showWeekends?: boolean;
  showTodayLine?: boolean;
  todayDate?: string;
  showProgress?: boolean;
  showAvatars?: boolean;
  showDependencies?: boolean;
  showGroupRollups?: boolean;
}

export interface Member {
  id: string;
  name: string;
  role?: string;
  avatar?: string | null;
  color?: string;
}

export interface Group {
  id: string;
  name: string;
  color?: string;
  collapsed?: boolean;
}

export interface Dependency {
  targetId: string;
  type?: DependencyType;
}

export interface Task {
  id: string;
  groupId: string;
  parentId?: string | null;
  name: string;
  type?: TaskType;
  startDate: string;
  endDate?: string;
  progress?: number;
  color?: string;
  assigneeIds?: string[];
  dependencies?: Dependency[];
  tags?: string[];
  notes?: string;
}

export interface TopGanttProject {
  schemaVersion: "1.0";
  project: ProjectMetadata;
  settings?: ProjectSettings;
  members?: Member[];
  groups: Group[];
  tasks: Task[];
}
