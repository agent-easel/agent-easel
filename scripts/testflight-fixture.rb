#!/usr/bin/env ruby
require "fileutils"
exit if ARGV.first == "install"
command = ARGV[3]
output = ARGV.last.split(":", 2).last
case command
when "store_history"
  history = File.size?(ENV.fetch("UPLOADS")) ? "AFTER_UPLOAD" : "STORE_HISTORY"
  File.write(output, ENV.fetch(history))
when "device_ipa"
  FileUtils.mkdir_p("#{output}/AgentEasel.xcarchive/dSYMs/NitroUI.app.dSYM")
  File.write("#{output}/AgentEasel.ipa", "fixture")
when "upload_internal"
  abort("Cancelled") if ENV["INTERRUPT"] == "before-lane"

  def opt_out_usage; end
  def default_platform(_name); end
  def platform(_name); yield; end
  def desc(_text); end
  def lane(name, &block)
    define_singleton_method(name, &block)
  end

  module UI
    def self.user_error!(message); abort(message); end
    def self.success(_message); end
  end

  def get_ipa_info_plist_value(ipa:, key:)
    abort unless File.read(ipa) == "fixture" && key == "CFBundleIdentifier"
    ENV["INTERRUPT"] == "bundle" ? "another.app" : "app.agenteasel.mobile"
  end

  def app_store_connect_api_key(**options)
    abort("Account unavailable") if ENV["INTERRUPT"] == "account"
  end

  module Spaceship
    module ConnectAPI
      class App
        def self.all(includes:)
          [Struct.new(:bundle_id).new("app.agenteasel.mobile")]
        end
      end
    end
  end

  def upload_to_testflight(**options)
    File.open(ENV.fetch("UPLOADS"), "a") { |file| file.puts(File.read(options.fetch(:ipa))) }
    abort("Unexpected distribution") unless options[:skip_submission] && options[:distribute_external] == false
    abort("Transport interrupted") if ENV["INTERRUPT"] == "transport"
  end

  load "fastlane/Fastfile"
  upload_internal(ipa: output)
else
  abort("Unexpected Fastlane command")
end
