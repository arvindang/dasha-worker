# Emails each moved account its claim link, once. Runs inside the old Rails app,
# the only place that still has the addresses. claims.mjs adds the settings below
# and pipes it in. Nothing is sent without SEND=yes. Send after the switch: the
# links only work on the new site.
#
#   CLAIM_KEY   the key export.mjs used          CLAIM_IDS  claims.json from export.mjs, e.g. [3,7]
#   TEST_TO     send one sample (its link won't work) and stop
#   SEND=yes    really send
#
# Sent ids are noted in storage/claims_sent_<key fingerprint>.txt, so running it
# again only sends the rest. Accepted by Resend isn't delivered: check for bounces.
require "json"
require "openssl"
key = ENV.fetch("CLAIM_KEY").strip
abort "CLAIM_KEY is too short" if key.length < 32
ids = JSON.parse(ENV.fetch("CLAIM_IDS"))
host = ENV.fetch("CLAIM_HOST", "https://dasha.fm")
link = ->(id) { "#{host}/claim##{Base64.urlsafe_encode64(OpenSSL::HMAC.digest("SHA256", key, "dasha-claim:v1:#{id}"), padding: false)}" }

ActionMailer::Base.logger = nil # the links are secrets

class ClaimMailer < ApplicationMailer
  P ||= "font-family: Georgia, 'Times New Roman', serif; font-size: 16px; line-height: 1.7; color: #2b2735; margin: 0 0 16px 0;"
  TEXT ||= <<~ERB
    Dasha.fm no longer uses email accounts. Your saved charts are safe, and one private link now opens them.

    Get your private link: <%= @link %>

    The link works once, for 30 days. Save the link you get there: it's the only way to open your charts on the web or connect a new assistant, and we can't recover it.

    ChatGPT and Claude stay connected, so you don't need to do anything there. Charts that nobody claims or connects an assistant to are erased after six months.

    We no longer use your email address and will delete it within 30 days. This is the last message from us.
  ERB
  HTML ||= <<~ERB
    <h1 class="dasha-h1" style="font-family: Georgia, 'Times New Roman', serif; font-size: 28px; font-weight: normal; color: #2b2735; margin: 0 0 16px 0; line-height: 1.3;">Your charts have a private link now</h1>
    <p style="#{P}">Dasha.fm no longer uses email accounts. Your saved charts are safe, and one private link now opens them.</p>
    <%= render "mailers/button", url: @link, label: "Get my private link" %>
    <p style="#{P} margin-top: 24px;">The link works once, for 30 days. Save the link you get there: it's the only way to open your charts on the web or connect a new assistant, and we can't recover it.</p>
    <p style="#{P}">ChatGPT and Claude stay connected, so you don't need to do anything there. Charts that nobody claims or connects an assistant to are erased after six months.</p>
    <p style="#{P}">We no longer use your email address and will delete it within 30 days. This is the last message from us.</p>
  ERB
  def claim(to, link)
    @link = link
    mail(to: to, subject: "Your Dasha.fm charts have a private link now") do |f|
      f.text { render inline: TEXT, layout: false }
      f.html { render inline: HTML, layout: "mailer" }
    end
  end
end

if ENV["TEST_TO"].present?
  ClaimMailer.claim(ENV["TEST_TO"], link.(0)).deliver_now
  puts "Sent one sample. Its link won't work."
  exit
end

log = Rails.root.join("storage/claims_sent_#{Digest::SHA256.hexdigest(key)[0, 12]}.txt")
log = Pathname(ENV["CLAIM_LOG"]) if ENV["CLAIM_LOG"].present?
done = log.exist? ? log.readlines.map(&:to_i) : []
users = User.where(id: ids - done).order(:id).to_a
puts "#{ids.size} claims, #{(ids & done).size} already sent, #{users.size} to send, #{(ids - done - users.map(&:id)).size} accounts no longer here"
unless ENV["SEND"] == "yes"
  puts "Dry run: nothing sent. Text of the message:", "", ClaimMailer.claim("someone@example.com", "#{host}/claim#…").text_part.decoded
  exit
end
failed = 0
users.each do |user|
  ClaimMailer.claim(user.email_address, link.(user.id)).deliver_now
  log.open("a") { |f| f.puts(user.id); f.fsync }
  sleep ENV.fetch("PAUSE", "0.6").to_f # Resend allows a few a second
rescue StandardError => e
  failed += 1
  puts "account #{user.id}: #{e.class}"
end
puts "Sent #{users.size - failed}, failed #{failed}. Run it again to retry those."
