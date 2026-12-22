// Which build this code is (2026-12-22). A build-time constant that next.config.ts writes into the code, not a
// setting read at run time: the same in a page and on the server only when both come from the same build.
export const BUILD_ID: string = process.env.PE_DESK_BUILD ?? "dev";

/** True when the server runs a different build from the one this page was made by: the page is old. */
export const isNewerBuild = (server: unknown, mine: string = BUILD_ID): boolean => typeof server === "string" && server !== "" && server !== mine;
