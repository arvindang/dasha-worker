# Account-tool, OAuth and page goldens from Rails. Test env, synthetic data, rolls back.
#   RAILS_ENV=test bin/rails runner ../dasha-worker/scripts/export_account.rb
require "json"
require "fileutils"
require "active_support/testing/time_helpers"
include ActiveSupport::Testing::TimeHelpers
abort "test env only" unless Rails.env.test?
OUT = File.expand_path("../goldens", __dir__)
Rack::Attack.enabled = false
BirthPlaces.define_singleton_method(:search) { |q| q.to_s =~ /pune/i ? [ { name: "Pune, Maharashtra, India", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata" } ] : [] }
BirthPlaces.define_singleton_method(:timezone_for) { |_, _| "Asia/Kolkata" }
PUNE = { date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune, India" }
MUMBAI = { date: "1990-03-15", time: "06:30", latitude: 19.076, longitude: 72.8777, timezone: "Asia/Kolkata", place: "Mumbai, India" }
LONDON = { date: "1962-07-01", time: "23:15", latitude: 51.5074, longitude: -0.1278, timezone: "Europe/London", place: "London", time_is_approximate: true }
steps = []; oauth = {}
travel_to(Time.utc(2026, 11, 24, 12, 34, 56)) do
  ActiveRecord::Base.transaction do
    s = ActionDispatch::Integration::Session.new(Rails.application); s.host!("dasha.fm"); s.https!
    user = User.create!(email_address: "golden@example.com"); other = User.create!(email_address: "other@example.com")
    app = Doorkeeper::Application.create!(name: "Golden", redirect_uri: "https://claude.ai/api/mcp/auth_callback", scopes: "mcp", confidential: false)
    tok = ->(u) { Doorkeeper::AccessToken.create!(application: app, resource_owner_id: u.id, scopes: "mcp", resource: "https://dasha.fm/mcp/me", expires_in: 86_400).token }
    tokens = { "me" => tok.(user), "other" => tok.(other) }
    ids = {}
    run = lambda do |who, tool, args = {}|
      real = args.dup
      real[:person_id] = ids.fetch(args[:person_id]) if args[:person_id].is_a?(String)
      s.post "/mcp/me", params: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: real } }.to_json,
        headers: { "Content-Type" => "application/json", "Accept" => "application/json, text/event-stream", "Authorization" => "Bearer #{tokens[who]}" }
      body = JSON.parse(s.response.body)
      r = body["result"]
      parsed = r && r["content"].map { |c| JSON.parse(c["text"]) rescue c["text"] }
      pid = parsed&.first.is_a?(Hash) && parsed.first.dig("person", "id")
      ids["##{ids.size + 1}"] = pid if pid && !ids.value?(pid)
      back = ids.invert
      scrub = ->(v) { case v when Hash then v.to_h { |k, x| [ k, k == "id" && back[x] ? back[x] : scrub.(x) ] } when Array then v.map(&scrub) else v end }
      warn "#{tool} #{args.except(:latitude, :longitude)} -> #{body.to_json[0, 230]}" if ENV["DEBUG"]
      steps << { who: who, tool: tool, args: args, isError: r && r["isError"], content: scrub.(parsed), error: body["error"] }
    end
    run.("me", "list_my_people")
    %w[get_my_chart get_my_dasha_timeline get_my_transits].each { |t| run.("me", t) }
    run.("me", "save_my_birth_details", PUNE)
    run.("me", "get_my_chart"); run.("me", "get_my_dasha_timeline"); run.("me", "get_my_dasha_timeline", { as_of: "2000-01-01" }); run.("me", "get_my_dasha_timeline", { as_of: "soon" })
    run.("me", "get_my_transits"); run.("me", "get_my_transits", { on: "2026-03-29", user_timezone: "America/Los_Angeles" }); run.("me", "get_my_transits", { user_timezone: "Nope" })
    run.("me", "save_my_birth_details", MUMBAI)
    run.("me", "list_my_people")
    run.("me", "save_person", PUNE.merge(name: "Priya", relationship: "partner"))
    run.("me", "save_person", PUNE)
    run.("me", "save_person", PUNE.merge(name: "Someone else", relationship: "friend"))
    run.("me", "save_person", MUMBAI.merge(name: "Me again", relationship: "friend"))
    run.("me", "save_person", LONDON)
    run.("me", "save_person", LONDON.merge(name: "  Nan  ", relationship: "family"))
    run.("me", "save_person", LONDON.merge(relationship: "other"))
    run.("me", "list_my_people")
    run.("me", "get_my_chart", { person_id: "#2" }); run.("me", "get_my_dasha_timeline", { person_id: "#3", as_of: "2026-01-01" }); run.("me", "get_my_transits", { person_id: "#3", on: "2026-05-05" })
    run.("me", "save_person", PUNE.merge(person_id: "#2", time: "07:10", name: "Priya S"))
    run.("me", "save_person", PUNE.merge(person_id: "#2", time: "07:10", name: "", relationship: "friend"))
    run.("me", "save_person", PUNE.merge(person_id: "#1"))
    run.("me", "save_person", PUNE.merge(name: "x" * 81)); run.("me", "save_person", PUNE.merge(relationship: "enemy")); run.("me", "save_person", PUNE.merge(time: "noon")); run.("me", "save_person", PUNE.merge(person_id: 999_999))
    run.("me", "save_person", PUNE.merge(person_id: "abc")) rescue nil
    run.("me", "save_person", { date: "1990-03-14", time: "06:40", place: "Pune" }); run.("me", "save_person", { date: "1990-03-14", time: "06:40", place: "Nowhere" })
    run.("me", "save_my_birth_details", { date: "1990-03-14" }); run.("me", "save_my_birth_details", MUMBAI.merge(time: "soon"))
    run.("me", "get_my_chart", { person_id: 999_999 }); run.("me", "get_my_chart", { person_id: 1.5 })
    run.("other", "list_my_people"); run.("other", "get_my_chart", { person_id: "#2" }); run.("other", "save_person", LONDON.merge(person_id: "#2")); run.("other", "get_my_transits", { person_id: "#1" })
    run.("other", "save_person", PUNE.merge(name: "Solo")); run.("other", "get_my_chart"); run.("other", "list_my_people")
    run.("me", "list_my_people"); run.("me", "nope")

    # OAuth: errors and successes, bodies only (tokens replaced).
    rec = ->(k) { h = s.response.headers; b = (JSON.parse(s.response.body) rescue nil); oauth[k] = { status: s.response.status, body: b.is_a?(Hash) ? b.to_h { |x, v| [ x, x =~ /token\z|client_id|issued_at|created_at/ && x != "token_type" ? "<#{x}>" : v ] } : (b || s.response.body[0, 80]), cache: h["Cache-Control"], www: h["WWW-Authenticate"], type: h["Content-Type"], location: h["Location"] } }
    reg = ->(b, raw = nil) { s.post "/oauth/register", params: raw || b.to_json, headers: { "Content-Type" => "application/json" } }
    reg.({ client_name: "Claude", redirect_uris: [ "https://claude.ai/api/mcp/auth_callback" ] }); rec.("register.ok"); cid = JSON.parse(s.response.body)["client_id"]
    reg.({ redirect_uris: [ "http://localhost:3000/cb", "https://a.example/cb" ], application_type: "native" }); rec.("register.two")
    reg.({ client_name: "x" }); rec.("register.no_uris"); reg.({ redirect_uris: [ "http://evil.example/cb" ] }); rec.("register.http"); reg.({ redirect_uris: [ "javascript:alert(1)" ] }); rec.("register.js"); reg.(nil, "{nope"); rec.("register.bad_json")
    reg.({ redirect_uris: [ "https://a.example/cb#frag" ] }); rec.("register.fragment"); reg.({ redirect_uris: "https://a.example/cb" }); rec.("register.string"); reg.({ redirect_uris: [ "http://127.0.0.1:99/cb" ] }); rec.("register.loopback")
    client = Doorkeeper::Application.find_by(uid: cid)
    verifier = "v" * 64; challenge = Base64.urlsafe_encode64(Digest::SHA256.digest(verifier), padding: false)
    grant = ->(**o) { Doorkeeper::AccessGrant.create!({ application: client, resource_owner_id: user.id, expires_in: 600, redirect_uri: "https://claude.ai/api/mcp/auth_callback", scopes: "mcp", resource: "https://dasha.fm/mcp/me" }.merge(o)).token }
    post = ->(p) { s.post "/oauth/token", params: p }
    ok = { grant_type: "authorization_code", redirect_uri: "https://claude.ai/api/mcp/auth_callback", client_id: cid, code_verifier: verifier }
    c = grant.(); post.(ok.merge(code: c)); rec.("token.ok"); t1 = JSON.parse(s.response.body)
    post.(ok.merge(code: c)); rec.("token.reuse")
    post.(ok.merge(code: "nope")); rec.("token.unknown_code"); post.(ok.merge(code: grant.(), code_verifier: "w" * 64)); rec.("token.bad_verifier"); post.(ok.except(:code_verifier).merge(code: grant.())); rec.("token.no_verifier")
    post.(ok.merge(code: grant.(), redirect_uri: "https://claude.ai/other")); rec.("token.bad_redirect"); post.(ok.except(:redirect_uri).merge(code: grant.())); rec.("token.no_redirect"); post.(ok.merge(code: grant.(), client_id: "nope")); rec.("token.bad_client"); post.(ok.merge(code: grant.(), client_id: app.uid)); rec.("token.other_client")
    post.(ok.except(:client_id).merge(code: grant.())); rec.("token.no_client"); post.(ok.except(:code)); rec.("token.no_code"); post.({}); rec.("token.empty"); post.(ok.merge(grant_type: "password")); rec.("token.bad_grant_type")
    g = grant.(); Doorkeeper::AccessGrant.by_token(g).update_columns(created_at: 11.minutes.ago); post.(ok.merge(code: g)); rec.("token.expired_code")
    rf = ->(t, **o) { post.({ grant_type: "refresh_token", refresh_token: t, client_id: cid }.merge(o)) }
    me = ->(t) { s.post "/mcp/me", params: { jsonrpc: "2.0", id: 1, method: "ping" }.to_json, headers: { "Content-Type" => "application/json", "Accept" => "application/json, text/event-stream", "Authorization" => "Bearer #{t}" }; s.response.status }
    rf.(t1["refresh_token"]); rec.("refresh.ok"); t2 = JSON.parse(s.response.body)
    rf.(t1["refresh_token"]); rec.("refresh.retry_before_use"); t2b = JSON.parse(s.response.body)
    oauth["seq.t1_before_use"] = me.(t1["access_token"]); oauth["seq.t2_use"] = me.(t2["access_token"]); oauth["seq.t1_after_use"] = me.(t1["access_token"]); oauth["seq.t2b_use"] = me.(t2b["access_token"])
    rf.(t1["refresh_token"]); rec.("refresh.after_use")
    rf.("nope"); rec.("refresh.unknown"); rf.(t2["refresh_token"], client_id: app.uid); rec.("refresh.other_client"); rf.(t2["refresh_token"], scope: "mcp admin"); rec.("refresh.scope_up"); post.({ grant_type: "refresh_token", client_id: cid }); rec.("refresh.missing")
    s.post "/oauth/revoke", params: { token: t2["access_token"], client_id: cid }; rec.("revoke.ok"); oauth["seq.revoked"] = me.(t2["access_token"]); rf.(t2["refresh_token"]); rec.("refresh.after_revoke")
    s.post "/oauth/revoke", params: { token: "nope", client_id: cid }; rec.("revoke.unknown"); s.post "/oauth/revoke", params: { token: "nope" }; rec.("revoke.no_client")
    s.post "/mcp/me", params: "{}", headers: { "Content-Type" => "application/json" }; rec.("me.none")
    Doorkeeper::AccessToken.by_token(t2b["access_token"]).update_columns(created_at: 2.hours.ago); oauth["seq.expired_access"] = me.(t2b["access_token"])
    rf.(t2b["refresh_token"]); rec.("refresh.after_access_expiry")
    [ [ "blank", nil ], [ "slash", "https://dasha.fm/mcp/me/" ], [ "old", "https://dasha.fm/mcp" ] ].each { |k, r| t = Doorkeeper::AccessToken.create!(application: app, resource_owner_id: user.id, scopes: "mcp", resource: r, expires_in: 3600).token; oauth["aud.#{k}"] = me.(t) }
    # /oauth/authorize, signed in
    sess = user.sessions.create!; jar = ActionDispatch::TestRequest.create.cookie_jar; jar.signed[:session_id] = sess.id; s.cookies["session_id"] = jar[:session_id]
    base = { client_id: cid, redirect_uri: "https://claude.ai/api/mcp/auth_callback", response_type: "code", scope: "mcp", state: "st", code_challenge: challenge, code_challenge_method: "S256", resource: "https://dasha.fm/mcp/me" }
    { "ok" => {}, "bad_client" => { client_id: "nope" }, "bad_redirect" => { redirect_uri: "https://evil.example/" }, "no_pkce" => { code_challenge: nil, code_challenge_method: nil }, "plain_pkce" => { code_challenge_method: "plain" }, "bad_scope" => { scope: "admin" }, "no_scope" => { scope: nil }, "token_type" => { response_type: "token" }, "no_type" => { response_type: nil }, "no_state" => { state: nil }, "no_resource" => { resource: nil }, "other_resource" => { resource: "https://evil.example/mcp" } }.each do |k, o|
      s.get "/oauth/authorize", params: base.merge(o).compact; rec.("authorize.#{k}"); oauth["authorize.#{k}"][:title] = s.response.body[/<h1>(.*?)<\/h1>/m, 1]
    end
    s.post "/oauth/authorize", params: base; rec.("authorize.approve"); s.delete "/oauth/authorize", params: base; rec.("authorize.deny")
    s.post "/oauth/authorize", params: base
    code = Rack::Utils.parse_nested_query(URI.parse(s.response.headers["Location"]).query)["code"]
    post.(ok.merge(code: code, code_verifier: "totally-wrong-verifier-" + "x" * 40)); rec.("e2e.wrong_verifier")
    s.cookies.delete("session_id")

    FileUtils.mkdir_p("#{OUT}/pages")
    pub = ActionDispatch::Integration::Session.new(Rails.application); pub.host!("dasha.fm"); pub.https!
    (%w[/ /connect /terms /privacy /support /learn /sitemap.xml] + Dir[Rails.root.join("app/views/learn/*.html.erb")].map { |f| File.basename(f, ".html.erb") }.reject { |n| n.start_with?("_") || n == "index" }.map { |n| "/learn/#{n}" }).each do |path|
      pub.get path
      File.write("#{OUT}/pages/#{path == "/" ? "home" : path.delete_prefix("/").tr("/", "_")}.html", pub.response.body)
      puts "#{path} #{pub.response.status} #{pub.response.body.bytesize}"
    end
    raise ActiveRecord::Rollback
  end
end
File.write("#{OUT}/account.json", JSON.pretty_generate(steps)); File.write("#{OUT}/oauth.json", JSON.pretty_generate(oauth))
puts "#{steps.size} steps, #{oauth.size} oauth, leftover #{User.where(email_address: %w[golden@example.com other@example.com]).count}"
