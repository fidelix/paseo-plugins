import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { createContext, useContext } from "react";
import { byIndicator } from "./workspace-status";

export const IndicatorContext = createContext<(workspace: PluginWorkspaceSnapshot) => WorkspaceIndicator>(byIndicator);
export const useSidebarIndicator = () => useContext(IndicatorContext);
