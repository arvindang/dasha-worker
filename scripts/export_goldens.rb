# Exports goldens from the Rails app. Run from the dasha-fm checkout:
#   RAILS_ENV=test bin/rails runner ../dasha-worker/scripts/export_goldens.rb
# All births are synthetic. Nothing is written to a database (protocol goldens
# use a transaction that rolls back), and place lookups are stubbed.
require "json"
require "zlib"
require "active_support/testing/time_helpers"
include ActiveSupport::Testing::TimeHelpers

OUT = File.expand_path("../goldens", __dir__)
NOW = Time.utc(2026, 11, 24, 12, 34, 56)
T = Mcp::Tools
rng = Random.new(20261124)

PLACES = {
  "pune, india" => [ { name: "Pune, Maharashtra, India", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata" } ],
  "springfield" => [
    { name: "Springfield, Illinois, United States", latitude: 39.799, longitude: -89.644, timezone: "America/Chicago" },
    { name: "Springfield, Missouri, United States", latitude: 37.2082, longitude: -93.2923, timezone: "America/Chicago" }
  ]
}
BirthPlaces.define_singleton_method(:search) { |q| q.to_s.strip.length < 2 ? [] : PLACES[q.to_s.strip.downcase] || [] }
BirthPlaces.define_singleton_method(:timezone_for) { |lat, lon| lat.abs > 89.5 ? nil : "Asia/Kolkata" }

@cases = []
def add(group, tool, args)
  klass = { "find_birth_place" => T::FindBirthPlace, "calculate_natal_chart" => T::CalculateNatalChart,
            "get_dasha_timeline" => T::GetDashaTimeline, "get_transits" => T::GetTransits }.fetch(tool)
  res = klass.call(**args)
  h = res.to_h
  @cases << { group: group, tool: tool, args: args,
              result: { isError: h[:isError] ? true : false, texts: h[:content].map { |c| c[:text] }, structured: h[:structuredContent] } }
rescue ArgumentError, TypeError, NoMethodError => e
  @cases << { group: group, tool: tool, args: args, raised: "#{e.class}: #{e.message}"[0, 200] }
end

zones = File.readlines("/usr/share/zoneinfo/zone.tab").reject { |l| l.start_with?("#") }.map do |l|
  _, coord, tz = l.chomp.split("\t")
  m = coord.match(/\A([+-])(\d{2})(\d{2})(\d{2})?([+-])(\d{3})(\d{2})(\d{2})?\z/)
  lat = (m[2].to_i + m[3].to_i / 60.0 + m[4].to_i / 3600.0) * (m[1] == "-" ? -1 : 1)
  lon = (m[6].to_i + m[7].to_i / 60.0 + m[8].to_i / 3600.0) * (m[5] == "-" ? -1 : 1)
  [ tz, lat.round(4), lon.round(4) ]
end
viewer_zones = %w[UTC America/Los_Angeles Europe/London Asia/Kolkata Australia/Lord_Howe Pacific/Kiritimati America/St_Johns]

birth = ->(z, y, mo, d, h, mi) { { date: format("%04d-%02d-%02d", y, mo, d), time: format("%02d:%02d", h, mi), latitude: z[1], longitude: z[2], timezone: z[0] } }
trio = lambda do |group, b, y|
  add(group, "calculate_natal_chart", b.merge(time_is_approximate: rng.rand < 0.2))
  add(group, "get_dasha_timeline", b.merge(as_of: (Date.new(y, 1, 1) + rng.rand(-400..52_000)).iso8601))
  add(group, "get_transits", b.merge(on: (Date.new(1900, 1, 1) + rng.rand(0..73_000)).iso8601, user_timezone: viewer_zones.sample(random: rng)))
end

travel_to(NOW) do
  # Every zone once, then weighted towards living people.
  zones.each { |z| y = rng.rand(1920..2026); trio.("birth", birth.(z, y, rng.rand(1..12), rng.rand(1..28), rng.rand(24), rng.rand(60)), y) }
  { 1800..1899 => 60, 1900..1945 => 120, 1946..2026 => 220, 2027..2399 => 40 }.each do |r, n|
    n.times { z = zones.sample(random: rng); y = rng.rand(r); trio.("birth", birth.(z, y, rng.rand(1..12), rng.rand(1..28), rng.rand(24), rng.rand(60)), y) }
  end
  # Leap days, year ends, poles, date line.
  [ [ 1904, 2, 29, 0, 0 ], [ 1996, 2, 29, 23, 59 ], [ 2000, 2, 29, 12, 0 ], [ 1999, 12, 31, 23, 59 ], [ 1900, 1, 1, 0, 0 ], [ 1800, 1, 1, 0, 0 ], [ 2399, 12, 31, 23, 59 ] ].each do |p|
    [ [ "Asia/Kolkata", 18.5204, 73.8567 ], [ "Arctic/Longyearbyen", 78.2167, 15.6333 ], [ "Antarctica/McMurdo", -77.85, 166.6667 ], [ "UTC", 90.0, 0.0 ], [ "UTC", -90.0, 0.0 ], [ "Pacific/Auckland", -36.85, 180.0 ], [ "Pacific/Apia", -13.83, -180.0 ], [ "UTC", 0.0, 0.0 ] ].each { |z| trio.("edge", birth.(z, *p), p[0]) }
  end
  # Clock changes: skipped and repeated local hours.
  %w[America/New_York Europe/London Asia/Kolkata Australia/Sydney America/Sao_Paulo Europe/Berlin Asia/Tehran Africa/Cairo America/Chicago Asia/Singapore].each do |tz|
    z = zones.find { |x| x[0] == tz } || [ tz, 10.0, 10.0 ]
    TZInfo::Timezone.get(tz).transitions_up_to(Time.utc(2026, 1, 1), Time.utc(1900, 1, 1)).sample(12, random: rng).each do |tr|
      [ -30, 30 ].each do |off|
        l = tr.at.to_time.utc + [ tr.previous_offset, tr.offset ].map(&:observed_utc_offset).min + off * 60 + (tr.previous_offset.observed_utc_offset - tr.offset.observed_utc_offset).abs
        l = Time.at(l.to_i).utc
        n = TZInfo::Timezone.get(tz).periods_for_local(Time.utc(l.year, l.month, l.day, l.hour, l.min)).size
        add({ 0 => "skipped", 1 => "edge", 2 => "repeated" }[n], "calculate_natal_chart", birth.(z, l.year, l.month, l.day, l.hour, l.min))
      end
    end
  end

  pune = { date: "1990-03-14", time: "06:40", latitude: 18.5204, longitude: 73.8567, timezone: "Asia/Kolkata", place: "Pune, India" }
  nc = "calculate_natal_chart"
  add("input", nc, pune)
  [ "6:40 AM", "6:40 pm", "6:40PM", "06:40:30", "18:40", "6 AM", "6pm", "12 AM", "12 PM", "12:00 AM", "12:30pm", "13:00 PM", "0:05", "00:00", "24:00", "24:01", "23:60", "25:00", "7", "noon", "", "   ", " 06:40 ", "6:4", "6.40", "06:40 hrs", "06:40Z", "06:40+05:30", "1990-03-14T06:40", "06:40:60", "06:40:61", "6:40 a.m.", "6:40 A.M", "6:405 PM", "6:40 AMX", "0640", "6:40  AM", "06:40:30 PM", "-6:40", "6:-4", nil ].each { |t| add("time", nc, pune.merge(time: t)) }
  [ "1990-3-14", "19900314", "1990-03-14T06:40:00", "1990/03/14", "14-03-1990", "1990-02-30", "1990-073", "1990-W11-3", "1799-12-31", "2400-01-01", "90-03-14", "March 14 1990", "", "  1990-03-14", "1990-03-14 ", "1990-13-01", "0000-01-01", "-1990-03-14", "1990-03", "1990-03-14xyz", "1990-00-10", nil ].each { |d| add("date", nc, pune.merge(date: d)) }
  [ "America/Chicago", "Asia/Calcutta", "asia/kolkata", "ASIA/KOLKATA", "Eastern Time (US & Canada)", "Mumbai", "IST", "EST", "EST5EDT", "GMT+5", "UTC+5:30", "+05:30", "UTC", "Etc/GMT+5", "GMT", "Z", "Mars/Base", "US/Pacific", "Kolkata", "", "  ", "x" * 100, "Say \"hi\"", "Local", "utc" ].each { |z| add("timezone", nc, pune.merge(timezone: z)) }
  [ [ 91, 0 ], [ -90.1, 0 ], [ 0, 181 ], [ "18.5", "73.8" ], [ "abc", 10 ], [ 10, "abc" ], [ nil, 73.8 ], [ 18.5, nil ], [ 0, 0 ], [ "1e1", "2e1" ], [ " 18.5 ", "73" ], [ "1_0", "2" ], [ "0x10", "1" ], [ "", "" ], [ 89.9, 0 ] ].each do |la, lo|
    add("coords", nc, pune.merge(latitude: la, longitude: lo)); add("coords", nc, pune.except(:place, :timezone).merge(latitude: la, longitude: lo))
  end
  [ "Pune, India", "  pune, INDIA ", "Nowhereville", "x", "", "Say \"hi\" #{"y" * 90}", "Springfield" ].each do |pl|
    add("place", nc, { date: "1990-03-14", time: "06:40", place: pl }); add("place", "find_birth_place", { query: pl })
    add("place", nc, { date: "1990-03-14", time: "06:40", place: pl, timezone: "America/New_York" })
  end
  add("input", nc, {}); add("input", nc, { date: "1990-03-14" }); add("input", nc, { time: "06:40" }); add("input", nc, pune.except(:latitude, :longitude, :timezone, :place))
  [ true, false, "true", "false", "1", "0", 1, 0, "", nil, "yes", "off", "t", "f" ].each { |v| add("approx", nc, pune.merge(time_is_approximate: v)) }
  add("now", "get_dasha_timeline", pune); add("now", "get_dasha_timeline", pune.merge(as_of: "")); add("now", "get_dasha_timeline", pune.merge(as_of: "soon"))
  viewer_zones.each { |z| add("now", "get_transits", { user_timezone: z }); add("now", "get_transits", pune.merge(user_timezone: z)); add("sky", "get_transits", { on: "2026-03-29", user_timezone: z }) }
  [ "Nope/Zone", "", "Eastern Time (US & Canada)", "Asia/Calcutta" ].each { |z| add("now", "get_transits", { user_timezone: z }) }
  [ "tomorrow", "2026-02-30", "", nil ].each { |o| add("sky", "get_transits", { on: o }) }
  add("input", "get_transits", { date: "1990-03-14" }); add("input", "get_transits", { date: "1990-03-14", time: "06:40" }); add("input", "get_transits", { latitude: 1.0, longitude: 2.0 }); add("input", "get_transits", { time_is_approximate: true })
  add("input", "get_transits", pune.merge(on: "2026-10-01", time_is_approximate: true))
  150.times { add("sky", "get_transits", { on: (Date.new(1900, 1, 1) + rng.rand(0..73_000)).iso8601, user_timezone: zones.sample(random: rng)[0] }) }
end

File.binwrite("#{OUT}/cases.json.gz", Zlib.gzip(JSON.generate(@cases.map { |c| c.merge(now: NOW.to_i) }), level: 9))
puts "#{@cases.size} cases", @cases.group_by { |c| [ c[:group], c.key?(:raised) ? "raised" : (c[:result][:isError] ? "error" : "ok") ] }.transform_values(&:size).sort.to_h
puts @cases.select { |c| c[:raised] }.map { |c| [ c[:args].slice(:date, :time, :latitude, :longitude, :timezone, :time_is_approximate, :on), c[:raised] ].inspect }

File.write(File.expand_path("../src/zones.json", __dir__), JSON.generate({ identifiers: TZInfo::Timezone.all_identifiers.sort, rails: ActiveSupport::TimeZone::MAPPING }))
