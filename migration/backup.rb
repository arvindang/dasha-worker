# Copies the live database into one complete file and prints what it holds, for
# export.mjs to insist on. Run inside the Rails container, in maintenance mode:
#   docker exec -i <container> bin/rails runner - < migration/backup.rb > expect.json
# A plain copy of the .sqlite3 file would miss whatever is still in the WAL.
require "json"
require "digest"
out = ENV["BACKUP_TO"].presence || Rails.root.join("storage/move.sqlite3").to_s
abort "#{out} already exists" if File.exist?(out)
File.umask(0o077)
db = ActiveRecord::Base.connection
count = ->(conn) { %w[users birth_profiles oauth_applications oauth_access_tokens tool_call_counts].to_h { |t| [ t, conn.select_rows("SELECT count(*), coalesce(max(id), 0) FROM #{t}").first ] } }
before = count.(db)
db.execute("VACUUM INTO #{db.quote(out)}")
abort "the database changed during the copy: is maintenance mode on?" unless count.(db) == before
puts JSON.generate(sha256: Digest::SHA256.file(out).hexdigest, rows: before)
