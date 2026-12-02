export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EVENTS?: AnalyticsEngineDataset;
  MCP_LIMIT?: RateLimit;
  LINK_LIMIT?: RateLimit;
  REGISTER_LIMIT?: RateLimit;
  AUTH_LIMIT?: RateLimit;
  TOKEN_LIMIT?: RateLimit;
  REVIEWER_LIMIT?: RateLimit;
  /** Secret. Signs links shown on the connect page and scrambles rate-limit keys. */
  SIGNING_KEY?: string;
  /** Secret, set only during the move: everyone without it waits. */
  CLOSED_KEY?: string;
  /** "true" on test copies: search engines are told to stay away. */
  NOINDEX?: string;
  /** Shown to assistants instead of "Dasha.fm", so a test copy isn't mistaken for the real one. */
  SERVER_TITLE?: string;
  /**
   * "true" turns on what needs the next ChatGPT plugin review: charts cast on the collection
   * connector are kept, and remove_person. Off in production until the resubmission.
   */
  PLUGIN_V2?: string;
  REVIEWER_SIGN_IN_ENABLED?: string;
  /** "true" shows charts in the chat: chart tools point at the MCP Apps widget and send it an SVG. */
  CHART_WIDGET?: string;
  /** "true" lists compare_charts on both connectors. */
  COMPARE_CHARTS?: string;
  ANALYTICS_TOKEN?: string;
}
