# Protocol goldens for both endpoints, via the real routes. Rolls back.
#   RAILS_ENV=test bin/rails runner ../dasha-worker/scripts/export_protocol.rb
require "json"
OUT = File.expand_path("../goldens/protocol.json", __dir__)
abort "test env only" unless Rails.env.test?
out = {}
ActiveRecord::Base.transaction do
  user = User.create!(email_address: "golden@example.com")
  app = Doorkeeper::Application.create!(name: "Golden", redirect_uri: "https://claude.ai/api/mcp/auth_callback", scopes: "mcp", confidential: false)
  s = ActionDispatch::Integration::Session.new(Rails.application); s.host!("dasha.fm"); s.https!
  tok = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: "mcp", resource: "https://dasha.fm/mcp/me", expires_in: 3600)
  meta = { "io.modelcontextprotocol/protocolVersion" => "2026-07-28", "io.modelcontextprotocol/clientInfo" => { name: "openai-mcp", version: "1.0.0" }, "io.modelcontextprotocol/clientCapabilities" => {} }
  init = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } }
  call = lambda do |path, method, params, extra, token|
    h = { "Content-Type" => "application/json", "Accept" => "application/json, text/event-stream" }.merge(extra)
    h["Authorization"] = "Bearer #{token.token}" if token
    s.post path, params: { jsonrpc: "2.0", id: 1, method: method, params: params }.to_json, headers: h
    { status: s.response.status, type: s.response.headers["Content-Type"], auth: s.response.headers["WWW-Authenticate"], body: (JSON.parse(s.response.body) rescue s.response.body) }
  end
  modern = ->(m) { { "MCP-Protocol-Version" => "2026-07-28", "Mcp-Method" => m } }
  { "open" => [ "/mcp", nil ], "account" => [ "/mcp/me", tok ] }.each do |k, (path, t)|
    out["#{k}.initialize"] = call.(path, "initialize", init, {}, t)
    out["#{k}.initialize.2025-11-25"] = call.(path, "initialize", init.merge(protocolVersion: "2025-11-25"), {}, t)
    out["#{k}.discover"] = call.(path, "server/discover", { _meta: meta }, modern.("server/discover"), t)
    out["#{k}.tools.legacy"] = call.(path, "tools/list", {}, { "MCP-Protocol-Version" => "2025-06-18" }, t)
    out["#{k}.tools.modern"] = call.(path, "tools/list", { _meta: meta }, modern.("tools/list"), t)
    out["#{k}.missing_args"] = call.(path, "tools/call", { name: "calculate_natal_chart", arguments: {} }, {}, t)
    out["#{k}.unknown_tool"] = call.(path, "tools/call", { name: "nope", arguments: {} }, {}, t)
    out["#{k}.ping"] = call.(path, "ping", {}, {}, t)
  end
  pune = { date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune, India" }
  tc = ->(name, args) { call.("/mcp", "tools/call", { name: name, arguments: args }, {}, nil) }
  out["args.valid"] = tc.("calculate_natal_chart", pune)
  out["args.string_latitude"] = tc.("calculate_natal_chart", pune.merge(latitude: "18.5204", longitude: "73.8567"))
  out["args.string_bool"] = tc.("calculate_natal_chart", pune.merge(time_is_approximate: "true"))
  out["args.null_place"] = tc.("calculate_natal_chart", pune.merge(place: nil, timezone: nil))
  out["args.numeric_date"] = tc.("calculate_natal_chart", pune.merge(date: 19900314))
  out["args.numeric_time"] = tc.("calculate_natal_chart", pune.merge(time: 640))
  out["args.bad_format_date"] = tc.("calculate_natal_chart", pune.merge(date: "14 March 1990"))
  out["args.blank_date"] = tc.("calculate_natal_chart", pune.merge(date: ""))
  out["args.null_date"] = tc.("calculate_natal_chart", pune.merge(date: nil))
  out["args.extra"] = tc.("calculate_natal_chart", pune.merge(name: "Astrid", house_system: "placidus"))
  out["args.missing_time"] = tc.("calculate_natal_chart", pune.except(:time))
  out["args.array_place"] = tc.("calculate_natal_chart", pune.merge(place: [ "Pune" ]))
  out["args.query_missing"] = tc.("find_birth_place", {})
  out["args.query_number"] = tc.("find_birth_place", { query: 5 })
  out["args.none"] = call.("/mcp", "tools/call", { name: "get_transits" }, {}, nil).slice(:status, :type)
  out["args.null"] = call.("/mcp", "tools/call", { name: "calculate_natal_chart", arguments: nil }, {}, nil)
  out["args.list"] = call.("/mcp", "tools/call", { name: "calculate_natal_chart", arguments: [ 1 ] }, {}, nil)
  out["args.account_tool_on_open"] = tc.("get_my_chart", {})
  raw = lambda do |body, h|
    s.post "/mcp", params: body, headers: h
    { status: s.response.status, type: s.response.headers["Content-Type"], body: (JSON.parse(s.response.body) rescue s.response.body) }
  end
  j = { "Content-Type" => "application/json", "Accept" => "application/json, text/event-stream" }
  ping = { jsonrpc: "2.0", id: 1, method: "ping" }.to_json
  out["raw.bad_json"] = raw.("{nope", j)
  out["raw.empty"] = raw.("", j)
  out["raw.accept_json_only"] = raw.(ping, j.merge("Accept" => "application/json"))
  out["raw.accept_any"] = raw.(ping, j.merge("Accept" => "*/*"))
  out["raw.text_plain"] = raw.(ping, j.merge("Content-Type" => "text/plain"))
  out["raw.notification"] = raw.({ jsonrpc: "2.0", method: "notifications/initialized" }.to_json, j)
  out["raw.batch"] = raw.([ JSON.parse(ping), JSON.parse(ping).merge("id" => 2) ].to_json, j)
  out["raw.unknown_method"] = raw.({ jsonrpc: "2.0", id: 1, method: "nope/nope" }.to_json, j)
  out["raw.prompts_list"] = raw.({ jsonrpc: "2.0", id: 1, method: "prompts/list" }.to_json, j)
  out["raw.resources_list"] = raw.({ jsonrpc: "2.0", id: 1, method: "resources/list" }.to_json, j)
  out["raw.templates_list"] = raw.({ jsonrpc: "2.0", id: 1, method: "resources/templates/list" }.to_json, j)
  out["raw.set_level"] = raw.({ jsonrpc: "2.0", id: 1, method: "logging/setLevel", params: { level: "info" } }.to_json, j)
  out["raw.bad_protocol_header"] = raw.(ping, j.merge("MCP-Protocol-Version" => "1999-01-01"))
  out["raw.origin"] = raw.(ping, j.merge("Origin" => "https://evil.example"))
  out["raw.modern_call"] = call.("/mcp", "tools/call", { name: "calculate_natal_chart", arguments: pune, _meta: meta }, modern.("tools/call").merge("Mcp-Name" => "calculate_natal_chart"), nil)
  out["raw.modern_error"] = call.("/mcp", "tools/call", { name: "calculate_natal_chart", arguments: pune.merge(time: "noon"), _meta: meta }, modern.("tools/call").merge("Mcp-Name" => "calculate_natal_chart"), nil)
  out["raw.modern_no_headers"] = call.("/mcp", "tools/list", { _meta: meta }, {}, nil)
  out["account.unauthorized"] = call.("/mcp/me", "tools/list", {}, {}, nil)
  %w[/.well-known/oauth-protected-resource /.well-known/oauth-protected-resource/mcp/me /.well-known/oauth-authorization-server /.well-known/openid-configuration /.well-known/openai-apps-challenge /mcp /mcp/me].each do |p|
    s.get p; out["GET #{p}"] = { status: s.response.status, type: s.response.headers["Content-Type"], allow: s.response.headers["allow"], body: s.response.body }
  end
  raise ActiveRecord::Rollback
end
File.write(OUT, JSON.pretty_generate(out))
out.each { |k, v| puts "#{k}: #{v[:status]} #{v[:body].to_json[0, 110]}" }
puts "leftover users: #{User.where(email_address: 'golden@example.com').count}"
