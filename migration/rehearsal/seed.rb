# Synthetic accounts for the rehearsal, in a throwaway database. Run by run.sh.
require "json"
require "zlib"
abort "refusing: not the rehearsal database" unless ActiveRecord::Base.connection_db_config.database.include?("rehearsal")
abort "refusing: not the rehearsal cache" unless SolidCache::Entry.connection_db_config.database.include?("rehearsal")
ActiveRecord::Schema.verbose = false
ActiveRecord::Base.establish_connection(:cache)
load Rails.root.join("db/cache_schema.rb").to_s
ActiveRecord::Base.establish_connection(:primary)
load Rails.root.join("db/schema.rb").to_s
base = ENV.fetch("BASE")
cases = JSON.parse(Zlib::GzipReader.open(File.expand_path("../../goldens/cases.json.gz", __dir__)).read)
births = cases.select { |c| c["group"] == "birth" && c["tool"] == "calculate_natal_chart" && c["args"]["date"].between?("1970-01-02", "2026-12-31") }.map { |c| c["args"] }
take = births.cycle
profile = lambda do |user, attrs = {}|
  b = take.next
  user.birth_profiles.create!({ birthday: b["date"], birth_time: b["time"], birth_time_approximate: b["time_is_approximate"] || false, birth_city: "#{b["timezone"].split("/").last}", birth_lat: b["latitude"], birth_long: b["longitude"], birth_timezone: b["timezone"] }.merge(attrs))
end
out = { users: {}, signin: {}, direct: {} }
user = lambda do |key, **attrs|
  u = User.create!(email_address: "#{key}@rehearsal.example", **attrs)
  out[:users][key] = u.id
  u
end
NASTY = [ "O'Brien; DROP TABLE charts; --", "Zoë 🌙 \"quoted\"", "line\nbreak /* not a comment */", "مريم", "<script>alert(1)</script>", "back\\slash 100%", "X'41'", "  spaced  " ]
ana = user.("ana")
profile.(ana, is_self: true)
NASTY.each_with_index { |n, i| profile.(ana, name: n, relationship: BirthProfile::RELATIONSHIPS[i % 4], birth_city: "#{n} place") }
profile.(ana) # no name
profile.(ana, name: "Seconds", birth_time: "23:59:58")
profile.(ana, name: "Midnight", birth_time: "00:00")
profile.(ana, name: "Whole degrees", birth_lat: 10, birth_long: -20, birth_timezone: "Africa/Abidjan")
profile.(ana, name: "South", birth_lat: -33.8688, birth_long: 151.2093, birth_timezone: "Australia/Sydney", birthday: "1999-12-31")
profile.(ana, name: "India 1947", birthday: "1947-08-15", birth_time: "00:01", birth_city: "Delhi", birth_lat: 28.6139, birth_long: 77.209, birth_timezone: "Asia/Kolkata")
profile.(ana, name: "London 1944", birthday: "1944-06-06", birth_time: "02:30", birth_city: "London", birth_lat: 51.5074, birth_long: -0.1278, birth_timezone: "Europe/London")
profile.(ana, name: "Old alias").update_columns(birth_timezone: "Central Time (US & Canada)")
%w[ben cy di ed fay guy hal].each { |k| u = user.(k); profile.(u, is_self: true); profile.(u, name: "#{k}'s friend", relationship: "friend") }
user.("gus")    # connected, nothing saved yet
user.("nobody") # signed in once, nothing saved, not connected
rev = user.("rev", reviewer_enabled: true, reviewer_password: "rehearsal-only-password")
profile.(rev, is_self: true, name: "Reviewer")
app = Doorkeeper::Application.create!(name: "Direct", redirect_uri: "https://a.example/cb\nhttps://b.example/cb", scopes: "mcp", confidential: false)
token = ->(u, **o) { t = Doorkeeper::AccessToken.create!({ application: app, resource_owner_id: u.id, scopes: "mcp", resource: "#{base}/mcp/me", expires_in: 86_400, use_refresh_token: true }.merge(o)); { access: t.token, refresh: t.refresh_token } }
fay = User.find(out[:users]["fay"])
out[:direct][:old_audience] = token.(fay, resource: "#{base}/mcp")
out[:direct][:blank_resource] = token.(fay, resource: nil)
out[:direct][:empty_resource] = token.(fay, resource: "")
out[:direct][:slash_resource] = token.(fay, resource: "#{base}/mcp/me/")
out[:direct][:guy] = token.(User.find(out[:users]["guy"]))
out[:direct_client] = app.uid
out[:bulk] = 25.times.map { |i| u = user.("bulk#{i}"); profile.(u, is_self: true); 11.times { |j| profile.(u, name: "Person #{j}", relationship: BirthProfile::RELATIONSHIPS[j % 4]) }; { id: u.id, **token.(u) } }
ToolCallCount.increment!(tool: "get_my_chart", endpoint: "account")
ToolCallCount.create!(day: Date.new(2026, 10, 1), tool: "get_transits", endpoint: "open", calls: 1234)
# Ids that were used and deleted must never come back.
gone = profile.(ana, name: "Deleted")
out[:deleted_person] = gone.id
gone.destroy!
late = user.("late"); out[:users].delete("late"); out[:deleted_user] = late.id; late.destroy!
%w[ana ben cy di ed gus].each { |k| u = User.find(out[:users][k]); u.issue_login_code!; out[:signin][k] = u.generate_token_for(:login_link) }
File.write(ENV.fetch("OUT"), JSON.pretty_generate(out))
puts "seeded #{User.count} users, #{BirthProfile.count} charts"
