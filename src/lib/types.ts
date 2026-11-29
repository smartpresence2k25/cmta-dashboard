export interface OpenPositionTelemetry {
  ticket: number;
  symbol: string;
  magic?: number;
  side: "BUY" | "SELL";
  lots: number;
  entry_price: number;
  current_price?: number;
  sl?: number;
  tp?: number;
  pnl: number;
  time_utc?: string;
  trail_active?: boolean;
  trail_stop?: number | null;
}

export interface BotStats {
  total: number;
  wins: number;
  losses: number;
  win_rate: number;
  profit_factor: number;
  gross: number;
  comm: number;
  net_pnl: number;
  best: number;
  worst: number;
  daily_entries: number;
  daily_net: number;
  spread?: number;
  bid?: number;
  ask?: number;
  confluence_score?: number;
}

export interface BotTelemetry {
  bot_id: string; // "vanguard" | "mql5-cand80-gold"
  bot_type: "PYTHON_BOT" | "MQL5_EA";
  status: "SCANNING" | "IN_TRADE" | "PAUSED" | "OFFLINE" | "ERROR";
  symbol: string;
  balance: number;
  equity: number;
  open_positions: OpenPositionTelemetry[];
  last_signal: string;
  error_log: string;
  stats: BotStats;
  updated_at: string;
}

export interface BotTrade {
  ticket: number;
  bot_id: string;
  symbol: string;
  side: "BUY" | "SELL";
  lots: number;
  entry_price: number;
  exit_price: number;
  gross?: number;
  comm?: number;
  net_pnl: number;
  dur_sec?: number;
  mfe?: number;
  mae?: number;
  init_sl?: number | null;
  init_tp?: number | null;
  sl_mod_count?: number;
  opened_at: string;
  closed_at: string;
  exit_reason: string;
}

export interface BotConfigRecord {
  bot_id: string;
  config_json: Record<string, unknown>;
  updated_at: string;
}

export interface BotNote {
  id: number;
  bot_id: string;
  category: "TRADE_UPDATE" | "PERFORMANCE" | "NOTE";
  title: string;
  content: string;
  created_at: string;
}

export interface AccountInfo {
  login: number;
  server: string;
  balance: number;
  equity: number;
  margin_free: number;
  profit: number;
}
