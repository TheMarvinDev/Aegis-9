"""Source wrappers that let /sandbox collect files created by user code.

Each wrapper runs the user's program, then prints new files created in the
working folder as base64 marker lines with a random token. The bot strips
the marker lines from the output and attaches the files to its answer.
"""

from __future__ import annotations

import re


def _quoted(value: str) -> str:
    return '"' + value + '"'


def _chunks(value: str, size: int = 20000) -> list[str]:
    return [value[i : i + size] for i in range(0, len(value), size)] or [""]


def _java_data(value: str) -> str:
    parts = [_quoted(part) for part in _chunks(value)]
    if len(parts) == 1:
        return parts[0]
    return 'String.join("", ' + ", ".join(parts) + ")"


def _kotlin_data(value: str) -> str:
    parts = [_quoted(part) for part in _chunks(value)]
    if len(parts) == 1:
        return parts[0]
    return "listOf(" + ", ".join(parts) + ').joinToString("")'


def _scala_data(value: str) -> str:
    parts = [_quoted(part) for part in _chunks(value)]
    if len(parts) == 1:
        return parts[0]
    return "List(" + ", ".join(parts) + ').mkString("")'


def _fill_input(
    template: str, input_name: str, input_data: str, input_mode: str
) -> str:
    return (
        template.replace("__AEGIS_INPUT_NAME__", input_name)
        .replace("__AEGIS_INPUT_DATA__", input_data)
        .replace("__AEGIS_INPUT_MODE__", input_mode)
    )


_JS_PREFIX = r'''
const __aegis_fs = require("fs");
const __aegis_path = require("path");
const __aegis_zlib = require("zlib");
const __aegis_cwd = process.cwd();
const __aegis_token = "__AEGIS_TOKEN__";
function __aegis_scan() {
  const out = [];
  function walk(dir, rel) {
    let names;
    try { names = __aegis_fs.readdirSync(dir); } catch (e) { return; }
    for (const name of names) {
      const full = __aegis_path.join(dir, name);
      let st;
      try { st = __aegis_fs.lstatSync(full); } catch (e) { continue; }
      if (st.isSymbolicLink()) continue;
      const r = rel ? rel + "/" + name : name;
      if (st.isDirectory()) walk(full, r);
      else if (st.isFile()) out.push(r);
    }
  }
  walk(__aegis_cwd, "");
  out.sort();
  return out;
}
const __aegisInputName = Buffer.from("__AEGIS_INPUT_NAME__", "base64").toString("utf8");
if (__aegisInputName.length > 0) {
  const __aegisInputMode = "__AEGIS_INPUT_MODE__";
  let __aegisInputData = __aegis_zlib.gunzipSync(Buffer.from(__AEGIS_INPUT_DATA__, "base64"));
  if (__aegisInputMode === "xor") {
    const __aegisFixed = Buffer.alloc(__aegisInputData.length);
    let __aegisPrev = 0;
    for (let __aegisIndex = 0; __aegisIndex < __aegisInputData.length; __aegisIndex++) { __aegisPrev ^= __aegisInputData[__aegisIndex]; __aegisFixed[__aegisIndex] = __aegisPrev; }
    __aegisInputData = __aegisFixed;
  } else if (__aegisInputMode === "delta") {
    const __aegisFixed = Buffer.alloc(__aegisInputData.length);
    let __aegisPrev = 0;
    for (let __aegisIndex = 0; __aegisIndex < __aegisInputData.length; __aegisIndex++) { __aegisPrev = (__aegisPrev + __aegisInputData[__aegisIndex]) & 255; __aegisFixed[__aegisIndex] = __aegisPrev; }
    __aegisInputData = __aegisFixed;
  }
  __aegis_fs.writeFileSync(__aegis_path.join(__aegis_cwd, __aegisInputName), __aegisInputData);
}
const __aegis_before = new Set(__aegis_scan());
let __aegis_done = false;
function __aegisXor(data) {
  const out = Buffer.alloc(data.length);
  let prev = 0;
  for (let i = 0; i < data.length; i++) { out[i] = data[i] ^ prev; prev = data[i]; }
  return out;
}
function __aegisDelta(data) {
  const out = Buffer.alloc(data.length);
  let prev = 0;
  for (let i = 0; i < data.length; i++) { out[i] = (data[i] - prev) & 255; prev = data[i]; }
  return out;
}
function __aegisPack(data) {
  try { return __aegis_zlib.gzipSync(data, { level: 9 }); } catch (e) { return null; }
}
function __aegis_dump() {
  if (__aegis_done) return;
  __aegis_done = true;
  const lines = [];
  let count = 0, total = 0, notes = 0;
  for (const rel of __aegis_scan()) {
    if (__aegis_before.has(rel)) continue;
    let data;
    try { data = __aegis_fs.readFileSync(__aegis_path.join(__aegis_cwd, rel)); } catch (e) { continue; }
    if (count >= 5) {
      if (notes < 5) { lines.push("[" + rel + " was not attached: too many files]"); notes++; }
      continue;
    }
    if (data.length > 10485760) {
      if (notes < 5) { lines.push("[" + rel + " was not attached: files are too large]"); notes++; }
      continue;
    }
    let wire = data;
    let prefix = "__AEGIS_FILE_";
    if (total + wire.length > 64512) {
      let best = __aegisPack(data);
      let bestPrefix = "__AEGIS_GZIP_";
      if (best === null || total + best.length > 64512) {
        best = null;
        bestPrefix = "";
        if (data.length <= 1048576) {
          const candidates = [["__AEGIS_GZIP_", data], ["__AEGIS_XOR_", __aegisXor(data)], ["__AEGIS_DELTA_", __aegisDelta(data)]];
          for (const [candidatePrefix, candidateData] of candidates) {
            const gz = __aegisPack(candidateData);
            if (gz && (best === null || gz.length < best.length)) { best = gz; bestPrefix = candidatePrefix; }
          }
        }
      }
      if (best === null || total + best.length > 64512) {
        if (notes < 5) { lines.push("[" + rel + " was not attached: files are too large]"); notes++; }
        continue;
      }
      wire = best;
      prefix = bestPrefix;
    }
    total += wire.length;
    count++;
    lines.push(prefix + __aegis_token + "__ " + Buffer.from(rel, "utf8").toString("base64") + " " + wire.toString("base64"));
  }
  if (lines.length) {
    process.stdout.write("\n" + lines.join("\n") + "\n");
  }
}
const __aegis_real_exit = process.exit.bind(process);
process.exit = function (code) { __aegis_dump(); __aegis_real_exit(code); };
'''


def _wrap_javascript(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    prefix = _fill_input(
        _JS_PREFIX, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    body = (
        "try {\n"
        + code
        + "\n} catch (__aegis_error) {\n"
        "  console.error((__aegis_error && __aegis_error.stack) || String(__aegis_error));\n"
        "  process.exitCode = 1;\n"
        "}\n"
        "__aegis_dump();\n"
    )
    return prefix + body


_RUBY_PREFIX = r'''
require "base64"
require "zlib"
module Aegis9Files
  def self.scan(base)
    out = []
    stack = [["", base]]
    until stack.empty?
      rel, dir = stack.pop
      names = begin
        Dir.children(dir)
      rescue SystemCallError
        []
      end
      names.each do |name|
        full = File.join(dir, name)
        st = begin
          File.lstat(full)
        rescue SystemCallError
          nil
        end
        next if st.nil? || st.symlink?
        r = rel.empty? ? name : rel + "/" + name
        if st.directory?
          stack << [r, full]
        elsif st.file?
          out << r
        end
      end
    end
    out.sort
  end
  def self.xor(data)
    out = "\x00".b * data.bytesize
    prev = 0
    i = 0
    data.each_byte do |b|
      out.setbyte(i, b ^ prev)
      prev = b
      i += 1
    end
    out
  end
  def self.delta(data)
    out = "\x00".b * data.bytesize
    prev = 0
    i = 0
    data.each_byte do |b|
      out.setbyte(i, (b - prev) & 255)
      prev = b
      i += 1
    end
    out
  end
  def self.gzip(data)
    Zlib.gzip(data, level: Zlib::BEST_COMPRESSION)
  rescue StandardError
    nil
  end
  def self.dump
    return if @dumped
    @dumped = true
    lines = []
    count = 0
    total = 0
    notes = 0
    scan(@base).each do |rel|
      next if @before.include?(rel)
      data = begin
        File.binread(File.join(@base, rel))
      rescue SystemCallError
        nil
      end
      next if data.nil?
      if count >= 5
        if notes < 5
          lines << "[" + rel + " was not attached: too many files]"
          notes += 1
        end
        next
      end
      if data.bytesize > 10485760
        if notes < 5
          lines << "[" + rel + " was not attached: files are too large]"
          notes += 1
        end
        next
      end
      wire = data
      prefix = "__AEGIS_FILE_"
      if total + wire.bytesize > 64512
        best = Aegis9Files.gzip(data)
        best_prefix = "__AEGIS_GZIP_"
        if best.nil? || total + best.bytesize > 64512
          best = nil
          best_prefix = ""
          if data.bytesize <= 1048576
            [["__AEGIS_GZIP_", data], ["__AEGIS_XOR_", Aegis9Files.xor(data)], ["__AEGIS_DELTA_", Aegis9Files.delta(data)]].each do |cand_prefix, cand_data|
              gz = Aegis9Files.gzip(cand_data)
              if gz && (best.nil? || gz.bytesize < best.bytesize)
                best = gz
                best_prefix = cand_prefix
              end
            end
          end
        end
        if best.nil? || total + best.bytesize > 64512
          if notes < 5
            lines << "[" + rel + " was not attached: files are too large]"
            notes += 1
          end
          next
        end
        wire = best
        prefix = best_prefix
      end
      total += wire.bytesize
      count += 1
      lines << prefix + "__AEGIS_TOKEN__" + "__ " + Base64.strict_encode64(rel.encode("UTF-8")) + " " + Base64.strict_encode64(wire)
    end
    unless lines.empty?
      $stdout.write("\n" + lines.join("\n") + "\n")
      $stdout.flush
    end
  end
end
__aegis_input_name = Base64.strict_decode64("__AEGIS_INPUT_NAME__").force_encoding("UTF-8")
unless __aegis_input_name.empty?
  __aegis_input_mode = "__AEGIS_INPUT_MODE__"
  __aegis_input_data = Zlib.gunzip(Base64.strict_decode64(__AEGIS_INPUT_DATA__))
  if __aegis_input_mode == "xor"
    __aegis_fixed = "\x00".b * __aegis_input_data.bytesize
    __aegis_prev = 0
    __aegis_index = 0
    __aegis_input_data.each_byte do |__aegis_byte|
      __aegis_prev ^= __aegis_byte
      __aegis_fixed.setbyte(__aegis_index, __aegis_prev)
      __aegis_index += 1
    end
    __aegis_input_data = __aegis_fixed
  elsif __aegis_input_mode == "delta"
    __aegis_fixed = "\x00".b * __aegis_input_data.bytesize
    __aegis_prev = 0
    __aegis_index = 0
    __aegis_input_data.each_byte do |__aegis_byte|
      __aegis_prev = (__aegis_prev + __aegis_byte) & 255
      __aegis_fixed.setbyte(__aegis_index, __aegis_prev)
      __aegis_index += 1
    end
    __aegis_input_data = __aegis_fixed
  end
  File.binwrite(File.join(Dir.pwd, __aegis_input_name), __aegis_input_data)
end
Aegis9Files.instance_variable_set(:@base, Dir.pwd)
Aegis9Files.instance_variable_set(:@before, Aegis9Files.scan(Dir.pwd))
at_exit { Aegis9Files.dump }
'''


def _wrap_ruby(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    prefix = _fill_input(
        _RUBY_PREFIX, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return prefix + "\n" + code


_PERL_PREFIX = r'''
BEGIN {
    our $__aegis_base = `pwd`;
    chomp $__aegis_base;
    our $__aegis_dumped = 0;
    our @__aegis_before;
    our $__aegis_b64 = sub {
        my ($data) = @_;
        my $table = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        my $out = "";
        my $len = length($data);
        my $i = 0;
        while ($i + 2 < $len) {
            my ($a, $b, $c) = unpack("C3", substr($data, $i, 3));
            my $n = ($a << 16) | ($b << 8) | $c;
            $out .= substr($table, ($n >> 18) & 63, 1) . substr($table, ($n >> 12) & 63, 1) . substr($table, ($n >> 6) & 63, 1) . substr($table, $n & 63, 1);
            $i += 3;
        }
        if ($i < $len) {
            my @bytes = unpack("C*", substr($data, $i));
            my $a = $bytes[0];
            my $b = @bytes > 1 ? $bytes[1] : 0;
            my $n = ($a << 16) | ($b << 8);
            $out .= substr($table, ($n >> 18) & 63, 1) . substr($table, ($n >> 12) & 63, 1);
            $out .= @bytes > 1 ? substr($table, ($n >> 6) & 63, 1) : "=";
            $out .= "=";
        }
        return $out;
    };
    our $__aegis_gzip_file = sub {
        my ($path) = @_;
        my $q = $path;
        $q =~ s/'/'\\''/g;
        my $out = `/usr/bin/gzip -9 -c '$q' 2>/dev/null`;
        return undef unless defined $out && length($out) > 0;
        return $out;
    };
    our $__aegis_tmp_seq = 0;
    our $__aegis_gzip_data = sub {
        my ($data) = @_;
        my $tmp = "/tmp/__aegis_gz_" . $$ . "_" . (++$__aegis_tmp_seq);
        open(my $fh, ">:raw", $tmp) or return undef;
        print $fh $data;
        close($fh);
        my $out = $__aegis_gzip_file->($tmp);
        unlink $tmp;
        return $out;
    };
    our $__aegis_xor = sub {
        my ($data) = @_;
        my @bytes = unpack("C*", $data);
        my @out;
        my $prev = 0;
        for my $v (@bytes) {
            push @out, $v ^ $prev;
            $prev = $v;
        }
        return pack("C*", @out);
    };
    our $__aegis_delta = sub {
        my ($data) = @_;
        my @bytes = unpack("C*", $data);
        my @out;
        my $prev = 0;
        for my $v (@bytes) {
            push @out, ($v - $prev) & 255;
            $prev = $v;
        }
        return pack("C*", @out);
    };
    our %__aegis_b64map = ();
    {
        my @__aegis_abc = split //, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        for my $__aegis_i (0 .. $#__aegis_abc) {
            $__aegis_b64map{$__aegis_abc[$__aegis_i]} = $__aegis_i;
        }
    }
    our $__aegis_unb64 = sub {
        my ($__aegis_text) = @_;
        $__aegis_text =~ s/[^A-Za-z0-9+\/]//g;
        my $__aegis_out = "";
        my $__aegis_len = length($__aegis_text);
        my $__aegis_pos = 0;
        while ($__aegis_pos < $__aegis_len) {
            my $__aegis_a = $__aegis_b64map{substr($__aegis_text, $__aegis_pos, 1)} // 0;
            my $__aegis_b = $__aegis_b64map{substr($__aegis_text, $__aegis_pos + 1, 1)} // 0;
            my $__aegis_c = $__aegis_pos + 2 < $__aegis_len ? ($__aegis_b64map{substr($__aegis_text, $__aegis_pos + 2, 1)} // 0) : 0;
            my $__aegis_d = $__aegis_pos + 3 < $__aegis_len ? ($__aegis_b64map{substr($__aegis_text, $__aegis_pos + 3, 1)} // 0) : 0;
            $__aegis_out .= chr(($__aegis_a << 2) | ($__aegis_b >> 4));
            $__aegis_out .= chr((($__aegis_b & 15) << 4) | ($__aegis_c >> 2)) if $__aegis_pos + 2 < $__aegis_len;
            $__aegis_out .= chr((($__aegis_c & 3) << 6) | $__aegis_d) if $__aegis_pos + 3 < $__aegis_len;
            $__aegis_pos += 4;
        }
        return $__aegis_out;
    };
    our $__aegis_gunzip_data = sub {
        my ($__aegis_data) = @_;
        my $__aegis_tmp = "/tmp/__aegis_gu_" . $$ . "_" . (++$__aegis_tmp_seq);
        open(my $__aegis_fh, ">:raw", $__aegis_tmp) or return "";
        print $__aegis_fh $__aegis_data;
        close($__aegis_fh);
        my $__aegis_out = `/usr/bin/gzip -d -c '$__aegis_tmp' 2>/dev/null`;
        unlink $__aegis_tmp;
        return defined $__aegis_out ? $__aegis_out : "";
    };
    our $__aegis_scan = sub {
        my @out;
        my $prefix = $__aegis_base;
        $prefix =~ s{/$}{};
        my @stack = ("");
        while (@stack) {
            my $rel = pop @stack;
            my $dir = $rel eq "" ? $prefix : "$prefix/$rel";
            opendir(my $dh, $dir) or next;
            my @names = sort grep { $_ ne "." && $_ ne ".." } readdir($dh);
            closedir($dh);
            for my $name (@names) {
                my $r = $rel eq "" ? $name : "$rel/$name";
                my $full = "$prefix/$r";
                next if -l $full;
                if (-d $full) {
                    push @stack, $r;
                } elsif (-f $full) {
                    push @out, $r;
                }
            }
        }
        return [ sort @out ];
    };
    {
        my $__aegis_in_name = $__aegis_unb64->("__AEGIS_INPUT_NAME__");
        if (length($__aegis_in_name) > 0) {
            my $__aegis_in_mode = "__AEGIS_INPUT_MODE__";
            my $__aegis_in_data = $__aegis_gunzip_data->($__aegis_unb64->(__AEGIS_INPUT_DATA__));
            if ($__aegis_in_mode eq "xor") {
                my @__aegis_bytes = unpack("C*", $__aegis_in_data);
                my @__aegis_fixed;
                my $__aegis_prev = 0;
                for my $__aegis_v (@__aegis_bytes) { $__aegis_prev ^= $__aegis_v; push @__aegis_fixed, $__aegis_prev; }
                $__aegis_in_data = pack("C*", @__aegis_fixed);
            } elsif ($__aegis_in_mode eq "delta") {
                my @__aegis_bytes = unpack("C*", $__aegis_in_data);
                my @__aegis_fixed;
                my $__aegis_prev = 0;
                for my $__aegis_v (@__aegis_bytes) { $__aegis_prev = ($__aegis_prev + $__aegis_v) & 255; push @__aegis_fixed, $__aegis_prev; }
                $__aegis_in_data = pack("C*", @__aegis_fixed);
            }
            if (open(my $__aegis_out, ">:raw", $__aegis_base . "/" . $__aegis_in_name)) {
                print $__aegis_out $__aegis_in_data;
                close($__aegis_out);
            }
        }
    }
    @__aegis_before = @{ $__aegis_scan->() };
}
END {
    our ($__aegis_base, $__aegis_dumped, $__aegis_scan, $__aegis_b64, $__aegis_gzip_file, $__aegis_gzip_data, $__aegis_xor, $__aegis_delta);
    our @__aegis_before;
    if (!$__aegis_dumped) {
        $__aegis_dumped = 1;
        my %seen = map { $_ => 1 } @__aegis_before;
        my @lines;
        my ($count, $total, $notes) = (0, 0, 0);
        for my $rel (@{ $__aegis_scan->() }) {
            next if $seen{$rel};
            my $path = $__aegis_base . '/' . $rel;
            next if -l $path;
            next unless -f $path;
            my $size = -s $path;
            next unless defined $size;
            if ($count >= 5) {
                if ($notes < 5) { push @lines, "[" . $rel . " was not attached: too many files]"; $notes++; }
                next;
            }
            if ($size > 10485760) {
                if ($notes < 5) { push @lines, "[" . $rel . " was not attached: files are too large]"; $notes++; }
                next;
            }
            my $raw;
            {
                open(my $fh, "<:raw", $path) or next;
                local $/;
                $raw = <$fh>;
                close($fh);
                $raw = "" unless defined $raw;
            }
            my $wire = $raw;
            my $prefix = "__AEGIS_FILE_";
            if ($total + length($wire) > 64512) {
                my $best = $__aegis_gzip_data->($raw);
                my $best_prefix = "__AEGIS_GZIP_";
                if (!defined $best || $total + length($best) > 64512) {
                    $best = undef;
                    $best_prefix = "";
                    if (length($raw) <= 1048576) {
                        for my $cand (
                            ["__AEGIS_GZIP_", $raw],
                            ["__AEGIS_XOR_", $__aegis_xor->($raw)],
                            ["__AEGIS_DELTA_", $__aegis_delta->($raw)],
                        ) {
                            my $gz = $__aegis_gzip_data->($cand->[1]);
                            if (defined $gz && (!defined $best || length($gz) < length($best))) {
                                $best = $gz;
                                $best_prefix = $cand->[0];
                            }
                        }
                    }
                }
                if (!defined $best || $total + length($best) > 64512) {
                    if ($notes < 5) { push @lines, "[" . $rel . " was not attached: files are too large]"; $notes++; }
                    next;
                }
                $wire = $best;
                $prefix = $best_prefix;
            }
            $total += length($wire);
            $count++;
            push @lines, $prefix . "__AEGIS_TOKEN__" . "__ " . $__aegis_b64->($rel) . " " . $__aegis_b64->($wire);
        }
        if (@lines) {
            print STDOUT "\n", join("\n", @lines), "\n";
        }
    }
}
'''


def _wrap_perl(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    prefix = _fill_input(
        _PERL_PREFIX, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return prefix + "\n" + code


_PHP_HARNESS = r'''
class Aegis9Files {
    private static $base = '';
    private static $before = array();
    private static $dumped = false;
    private static function scan($base) {
        $out = array();
        $stack = array(array('', $base));
        while (count($stack) > 0) {
            $item = array_pop($stack);
            $rel = $item[0];
            $dir = $item[1];
            $names = @scandir($dir);
            if ($names === false) continue;
            foreach ($names as $name) {
                if ($name === '.' || $name === '..') continue;
                $full = $dir . '/' . $name;
                if (is_link($full)) continue;
                $r = $rel === '' ? $name : $rel . '/' . $name;
                if (is_dir($full)) { $stack[] = array($r, $full); }
                elseif (is_file($full)) { $out[] = $r; }
            }
        }
        sort($out, SORT_STRING);
        return $out;
    }
    private static function xorData($data) {
        $n = strlen($data);
        $out = str_repeat("\0", $n);
        $prev = 0;
        for ($i = 0; $i < $n; $i++) {
            $v = ord($data[$i]);
            $out[$i] = chr($v ^ $prev);
            $prev = $v;
        }
        return $out;
    }
    private static function deltaData($data) {
        $n = strlen($data);
        $out = str_repeat("\0", $n);
        $prev = 0;
        for ($i = 0; $i < $n; $i++) {
            $v = ord($data[$i]);
            $out[$i] = chr(($v - $prev) & 255);
            $prev = $v;
        }
        return $out;
    }
    public static function start() {
        self::$base = getcwd();
        $inputName = base64_decode('__AEGIS_INPUT_NAME__');
        if ($inputName !== false && $inputName !== '') {
            $inputMode = '__AEGIS_INPUT_MODE__';
            $inputData = @gzdecode(base64_decode(__AEGIS_INPUT_DATA__));
            if ($inputData !== false) {
                if ($inputMode === 'xor') {
                    $inputLength = strlen($inputData);
                    $inputPrev = 0;
                    for ($inputIndex = 0; $inputIndex < $inputLength; $inputIndex++) {
                        $inputPrev ^= ord($inputData[$inputIndex]);
                        $inputData[$inputIndex] = chr($inputPrev);
                    }
                } elseif ($inputMode === 'delta') {
                    $inputLength = strlen($inputData);
                    $inputPrev = 0;
                    for ($inputIndex = 0; $inputIndex < $inputLength; $inputIndex++) {
                        $inputPrev = ($inputPrev + ord($inputData[$inputIndex])) & 255;
                        $inputData[$inputIndex] = chr($inputPrev);
                    }
                }
                @file_put_contents(self::$base . '/' . $inputName, $inputData);
            }
        }
        self::$before = self::scan(self::$base);
        register_shutdown_function(array('Aegis9Files', 'dump'));
    }
    public static function dump() {
        if (self::$dumped) return;
        self::$dumped = true;
        $lines = array();
        $count = 0;
        $total = 0;
        $notes = 0;
        foreach (self::scan(self::$base) as $rel) {
            if (in_array($rel, self::$before, true)) continue;
            $path = self::$base . '/' . $rel;
            if (is_link($path) || !is_file($path)) continue;
            $size = @filesize($path);
            if ($size === false) continue;
            if ($count >= 5) {
                if ($notes < 5) { $lines[] = '[' . $rel . ' was not attached: too many files]'; $notes++; }
                continue;
            }
            if ($size > 10485760) {
                if ($notes < 5) { $lines[] = '[' . $rel . ' was not attached: files are too large]'; $notes++; }
                continue;
            }
            $data = @file_get_contents($path);
            if ($data === false) continue;
            $wire = $data;
            $prefix = '__AEGIS_FILE_';
            if ($total + strlen($wire) > 64512) {
                $best = @gzencode($data, 9);
                $bestPrefix = '__AEGIS_GZIP_';
                if ($best === false || $total + strlen($best) > 64512) {
                    $best = null;
                    $bestPrefix = '';
                    if (strlen($data) <= 1048576) {
                        $cands = array(
                            '__AEGIS_GZIP_' => $data,
                            '__AEGIS_XOR_' => self::xorData($data),
                            '__AEGIS_DELTA_' => self::deltaData($data),
                        );
                        foreach ($cands as $candPrefix => $candData) {
                            $gz = @gzencode($candData, 9);
                            if ($gz !== false && ($best === null || strlen($gz) < strlen($best))) {
                                $best = $gz;
                                $bestPrefix = $candPrefix;
                            }
                        }
                    }
                }
                if ($best === null || $total + strlen($best) > 64512) {
                    if ($notes < 5) { $lines[] = '[' . $rel . ' was not attached: files are too large]'; $notes++; }
                    continue;
                }
                $wire = $best;
                $prefix = $bestPrefix;
            }
            $total += strlen($wire);
            $count++;
            $lines[] = $prefix . '__AEGIS_TOKEN__' . '__ ' . base64_encode($rel) . ' ' . base64_encode($wire);
        }
        if (count($lines) > 0) {
            echo "\n" . implode("\n", $lines) . "\n";
        }
    }
}
Aegis9Files::start();
'''

_PHP_OPEN_RE = re.compile(r"<\?php", re.IGNORECASE)


def _wrap_php(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _PHP_OPEN_RE.search(code)
    if match is None:
        return code
    harness = _fill_input(
        _PHP_HARNESS, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return code[: match.end()] + harness + code[match.end():]


_R_PREFIX = r'''
local({
  __aegis_base <- normalizePath(getwd(), winslash = "/")
  __aegis_scan <- function(base) {
    files <- list.files(base, recursive = TRUE, all.files = TRUE, no.. = TRUE, include.dirs = FALSE, full.names = FALSE)
    out <- character(0)
    for (rel in files) {
      full <- file.path(base, rel)
      link <- Sys.readlink(full)
      if (!is.na(link) && nzchar(link)) next
      info <- file.info(full)
      if (is.na(info$isdir) || isTRUE(info$isdir)) next
      out <- c(out, gsub("\\\\", "/", rel))
    }
    sort(out, method = "radix")
  }
  __aegis_b64 <- function(bytes) {
    alphabet <- c(LETTERS, letters, as.character(0:9), "+", "/")
    n <- length(bytes)
    if (n == 0L) return("")
    pad <- (3L - (n %% 3L)) %% 3L
    if (pad > 0L) bytes <- c(bytes, as.raw(rep(0L, pad)))
    idx <- seq.int(1L, length(bytes), by = 3L)
    b1 <- as.integer(bytes[idx])
    b2 <- as.integer(bytes[idx + 1L])
    b3 <- as.integer(bytes[idx + 2L])
    m <- cbind(
      alphabet[b1 %/% 4L + 1L],
      alphabet[(b1 %% 4L) * 16L + b2 %/% 16L + 1L],
      alphabet[(b2 %% 16L) * 4L + b3 %/% 64L + 1L],
      alphabet[b3 %% 64L + 1L]
    )
    out <- paste0(as.vector(t(m)), collapse = "")
    if (pad > 0L) {
      out <- paste0(substr(out, 1L, nchar(out) - pad), paste(rep("=", pad), collapse = ""))
    }
    out
  }
  __aegis_xor <- function(bytes) {
    n <- length(bytes)
    if (n == 0L) return(bytes)
    b <- as.integer(bytes)
    p <- c(0L, b[-n])
    as.raw(bitwXor(b, p))
  }
  __aegis_delta <- function(bytes) {
    n <- length(bytes)
    if (n == 0L) return(bytes)
    b <- as.integer(bytes)
    p <- c(0L, b[-n])
    as.raw((b - p) %% 256L)
  }
  __aegis_unb64 <- function(text) {
    alphabet <- c(LETTERS, letters, as.character(0:9), "+", "/")
    chars <- strsplit(text, "", fixed = TRUE)[[1]]
    chars <- chars[chars != "="]
    n <- length(chars)
    if (n == 0L) return(raw(0))
    v <- match(chars, alphabet) - 1L
    groups <- seq.int(1L, n, by = 4L)
    v0 <- v[groups]
    g1 <- groups + 1L
    has1 <- g1 <= n
    v1 <- integer(length(groups))
    v1[has1] <- v[g1[has1]]
    g2 <- groups + 2L
    has2 <- g2 <= n
    v2 <- integer(length(groups))
    v2[has2] <- v[g2[has2]]
    g3 <- groups + 3L
    has3 <- g3 <= n
    v3 <- integer(length(groups))
    v3[has3] <- v[g3[has3]]
    out <- integer(length(groups) * 3L)
    k <- seq.int(1L, length(out), by = 3L)
    out[k] <- v0 * 4L + v1 %/% 16L
    out[k + 1L] <- (v1 %% 16L) * 16L + v2 %/% 4L
    out[k + 2L] <- (v2 %% 4L) * 64L + v3
    keep <- logical(length(out))
    keep[k] <- TRUE
    keep[k + 1L] <- has1
    keep[k + 2L] <- has2
    as.raw(out[keep])
  }
  __aegis_input_name <- rawToChar(__aegis_unb64("__AEGIS_INPUT_NAME__"))
  if (nzchar(__aegis_input_name)) {
    __aegis_input_data <- memDecompress(__aegis_unb64(__AEGIS_INPUT_DATA__), type = "gzip")
    __aegis_input_mode <- "__AEGIS_INPUT_MODE__"
    if (__aegis_input_mode == "xor") {
      __aegis_bytes <- as.integer(__aegis_input_data)
      __aegis_prev <- 0L
      for (__aegis_i in seq_along(__aegis_bytes)) {
        __aegis_prev <- bitwXor(__aegis_prev, __aegis_bytes[__aegis_i])
        __aegis_bytes[__aegis_i] <- __aegis_prev
      }
      __aegis_input_data <- as.raw(__aegis_bytes)
    } else if (__aegis_input_mode == "delta") {
      __aegis_bytes <- cumsum(as.integer(__aegis_input_data)) %% 256L
      __aegis_input_data <- as.raw(__aegis_bytes)
    }
    writeBin(__aegis_input_data, file.path(__aegis_base, __aegis_input_name))
  }
  __aegis_before <- __aegis_scan(__aegis_base)
  __aegis_status <- 0L
  tryCatch(
    {
      eval(parse(text = __AEGIS_CODE_JSON__, keep.source = FALSE), envir = globalenv())
    },
    error = function(e) {
      cat("Error in ", conditionMessage(e), "\n", sep = "", file = stderr())
      __aegis_status <<- 1L
    }
  )
  __aegis_lines <- character(0)
  __aegis_count <- 0L
  __aegis_total <- 0
  __aegis_notes <- 0L
  for (rel in __aegis_scan(__aegis_base)) {
    if (rel %in% __aegis_before) next
    full <- file.path(__aegis_base, rel)
    size <- file.info(full)$size
    if (is.na(size)) next
    size <- as.numeric(size)
    if (__aegis_count >= 5L) {
      if (__aegis_notes < 5L) {
        __aegis_lines <- c(__aegis_lines, paste0("[", rel, " was not attached: too many files]"))
        __aegis_notes <- __aegis_notes + 1L
      }
      next
    }
    if (size > 10485760) {
      if (__aegis_notes < 5L) {
        __aegis_lines <- c(__aegis_lines, paste0("[", rel, " was not attached: files are too large]"))
        __aegis_notes <- __aegis_notes + 1L
      }
      next
    }
    __aegis_data <- readBin(full, what = "raw", n = size)
    __aegis_wire <- __aegis_data
    __aegis_prefix <- "__AEGIS_FILE_"
    if (__aegis_total + length(__aegis_wire) > 64512) {
      __aegis_best <- tryCatch(memCompress(__aegis_data, type = "gzip"), error = function(e) NULL)
      __aegis_best_prefix <- "__AEGIS_GZIP_"
      if (is.null(__aegis_best) || __aegis_total + length(__aegis_best) > 64512) {
        __aegis_best <- NULL
        __aegis_best_prefix <- ""
        if (length(__aegis_data) <= 1048576) {
          __aegis_candidates <- list(
            list("__AEGIS_GZIP_", __aegis_data),
            list("__AEGIS_XOR_", __aegis_xor(__aegis_data)),
            list("__AEGIS_DELTA_", __aegis_delta(__aegis_data))
          )
          for (__aegis_cand in __aegis_candidates) {
            __aegis_gz <- tryCatch(memCompress(__aegis_cand[[2]], type = "gzip"), error = function(e) NULL)
            if (!is.null(__aegis_gz) && (is.null(__aegis_best) || length(__aegis_gz) < length(__aegis_best))) {
              __aegis_best <- __aegis_gz
              __aegis_best_prefix <- __aegis_cand[[1]]
            }
          }
        }
      }
      if (is.null(__aegis_best) || __aegis_total + length(__aegis_best) > 64512) {
        if (__aegis_notes < 5L) {
          __aegis_lines <- c(__aegis_lines, paste0("[", rel, " was not attached: files are too large]"))
          __aegis_notes <- __aegis_notes + 1L
        }
        next
      }
      __aegis_wire <- __aegis_best
      __aegis_prefix <- __aegis_best_prefix
    }
    __aegis_total <- __aegis_total + length(__aegis_wire)
    __aegis_count <- __aegis_count + 1L
    __aegis_name <- __aegis_b64(charToRaw(enc2utf8(rel)))
    __aegis_lines <- c(__aegis_lines, paste0(__aegis_prefix, "__AEGIS_TOKEN__", "__ ", __aegis_name, " ", __aegis_b64(__aegis_wire)))
  }
  if (length(__aegis_lines) > 0L) {
    cat("\n", paste(__aegis_lines, collapse = "\n"), "\n", sep = "")
  }
  if (__aegis_status != 0L) quit(save = "no", status = __aegis_status)
})
'''


def _wrap_r(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    import json

    source = _fill_input(
        _R_PREFIX, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    source = source.replace("__aegis", ".aegis")
    return source.replace("__AEGIS_CODE_JSON__", json.dumps(code))


_JAVA_MAIN_RE = re.compile(
    r"(?P<mods>(?:(?:public|protected|private|static|final|synchronized|strictfp)\s+)*)"
    r"void\s+main\s*\(\s*(?:final\s+)?String\s*"
    r"(?:\[\s*\]\s*(?P<p1>[A-Za-z_$][\w$]*)"
    r"|(?P<p2>[A-Za-z_$][\w$]*)\s*\[\s*\]"
    r"|\.\.\.\s*(?P<p3>[A-Za-z_$][\w$]*))\s*\)"
)

_JAVA_HELPERS = r'''
static java.util.List<String> __aegis_scan() {
    java.nio.file.Path __b = java.nio.file.Paths.get(".").toAbsolutePath().normalize();
    java.util.List<String> __out = new java.util.ArrayList<>();
    try (java.util.stream.Stream<java.nio.file.Path> __s = java.nio.file.Files.walk(__b)) {
        __s.forEach(__p -> {
            try {
                if (java.nio.file.Files.isSymbolicLink(__p)) return;
                if (!java.nio.file.Files.isRegularFile(__p, java.nio.file.LinkOption.NOFOLLOW_LINKS)) return;
                __out.add(__b.relativize(__p).toString().replace(java.io.File.separatorChar, '/'));
            } catch (Exception __e) { }
        });
    } catch (Exception __e) { }
    java.util.Collections.sort(__out);
    return __out;
}
static byte[] __aegis_gz(byte[] __data) {
    try {
        java.io.ByteArrayOutputStream __out = new java.io.ByteArrayOutputStream();
        java.util.zip.GZIPOutputStream __gz = new java.util.zip.GZIPOutputStream(__out);
        __gz.write(__data);
        __gz.close();
        return __out.toByteArray();
    } catch (Exception __e) {
        return null;
    }
}
static byte[] __aegis_xor(byte[] __data) {
    byte[] __out = new byte[__data.length];
    int __prev = 0;
    for (int __i = 0; __i < __data.length; __i++) {
        int __v = __data[__i] & 255;
        __out[__i] = (byte) (__v ^ __prev);
        __prev = __v;
    }
    return __out;
}
static byte[] __aegis_delta(byte[] __data) {
    byte[] __out = new byte[__data.length];
    int __prev = 0;
    for (int __i = 0; __i < __data.length; __i++) {
        int __v = __data[__i] & 255;
        __out[__i] = (byte) ((__v - __prev) & 255);
        __prev = __v;
    }
    return __out;
}
static byte[] __aegis_unb64(String __aegis_text) {
    return java.util.Base64.getDecoder().decode(__aegis_text);
}
static void __aegis_input() {
    String __aegis_name = new String(__aegis_unb64("__AEGIS_INPUT_NAME__"), java.nio.charset.StandardCharsets.UTF_8);
    if (__aegis_name.isEmpty()) return;
    try {
        byte[] __aegis_gz = __aegis_unb64(__AEGIS_INPUT_DATA__);
        java.io.ByteArrayOutputStream __aegis_out = new java.io.ByteArrayOutputStream();
        java.util.zip.GZIPInputStream __aegis_in = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(__aegis_gz));
        byte[] __aegis_buf = new byte[8192];
        int __aegis_read;
        while ((__aegis_read = __aegis_in.read(__aegis_buf)) > 0) {
            __aegis_out.write(__aegis_buf, 0, __aegis_read);
        }
        __aegis_in.close();
        byte[] __aegis_data = __aegis_out.toByteArray();
        String __aegis_mode = "__AEGIS_INPUT_MODE__";
        int __aegis_prev = 0;
        if (__aegis_mode.equals("xor")) {
            for (int __aegis_i = 0; __aegis_i < __aegis_data.length; __aegis_i++) {
                __aegis_prev ^= (__aegis_data[__aegis_i] & 255);
                __aegis_data[__aegis_i] = (byte) __aegis_prev;
            }
        } else if (__aegis_mode.equals("delta")) {
            for (int __aegis_i = 0; __aegis_i < __aegis_data.length; __aegis_i++) {
                __aegis_prev = (__aegis_prev + (__aegis_data[__aegis_i] & 255)) & 255;
                __aegis_data[__aegis_i] = (byte) __aegis_prev;
            }
        }
        java.nio.file.Files.write(java.nio.file.Paths.get(".").toAbsolutePath().normalize().resolve(__aegis_name), __aegis_data);
    } catch (Exception __aegis_e) {
        throw new RuntimeException(__aegis_e);
    }
}
static void __aegis_dump(java.util.List<String> __before) {
    java.nio.file.Path __b = java.nio.file.Paths.get(".").toAbsolutePath().normalize();
    java.util.List<String> __lines = new java.util.ArrayList<>();
    int __count = 0;
    long __total = 0;
    int __notes = 0;
    java.util.Base64.Encoder __enc = java.util.Base64.getEncoder();
    for (String __rel : __aegis_scan()) {
        if (__before.contains(__rel)) continue;
        java.nio.file.Path __p = __b.resolve(__rel);
        long __size;
        try { __size = java.nio.file.Files.size(__p); } catch (Exception __e) { continue; }
        if (__count >= 5) {
            if (__notes < 5) { __lines.add("[" + __rel + " was not attached: too many files]"); __notes++; }
            continue;
        }
        if (__size > 10485760) {
            if (__notes < 5) { __lines.add("[" + __rel + " was not attached: files are too large]"); __notes++; }
            continue;
        }
        try {
            byte[] __data = java.nio.file.Files.readAllBytes(__p);
            byte[] __wire = __data;
            String __prefix = "__AEGIS_FILE_";
            if (__total + __wire.length > 64512) {
                boolean __done = false;
                byte[] __gzRaw = __aegis_gz(__data);
                if (__gzRaw != null && __total + __gzRaw.length <= 64512) {
                    __wire = __gzRaw;
                    __prefix = "__AEGIS_GZIP_";
                    __done = true;
                } else if (__data.length <= 1048576) {
                    byte[][] __cands = { __aegis_gz(__data), __aegis_gz(__aegis_xor(__data)), __aegis_gz(__aegis_delta(__data)) };
                    String[] __kinds = { "__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_" };
                    int __best = -1;
                    for (int __ci = 0; __ci < __cands.length; __ci++) {
                        if (__cands[__ci] != null && (__best < 0 || __cands[__ci].length < __cands[__best].length)) __best = __ci;
                    }
                    if (__best >= 0 && __total + __cands[__best].length <= 64512) {
                        __wire = __cands[__best];
                        __prefix = __kinds[__best];
                        __done = true;
                    }
                }
                if (!__done) {
                    if (__notes < 5) { __lines.add("[" + __rel + " was not attached: files are too large]"); __notes++; }
                    continue;
                }
            }
            __total += __wire.length;
            __count++;
            __lines.add(__prefix + "__AEGIS_TOKEN__" + "__ " + __enc.encodeToString(__rel.getBytes(java.nio.charset.StandardCharsets.UTF_8)) + " " + __enc.encodeToString(__wire));
        } catch (Exception __e) { }
    }
    if (!__lines.isEmpty()) {
        System.out.println();
        for (String __line : __lines) System.out.println(__line);
        System.out.flush();
    }
}
'''

_JAVA_MAIN = r'''
public static void main(String[] __aegis_args) throws Throwable {
    __aegis_input();
    java.util.List<String> __aegis_before = __aegis_scan();
    int __aegis_rc = 0;
    try {
        __aegis_user_main(__AEGIS_CALL__);
    } catch (Throwable __aegis_t) {
        __aegis_t.printStackTrace();
        __aegis_rc = 1;
    }
    __aegis_dump(__aegis_before);
    System.exit(__aegis_rc);
}
'''


def _wrap_java(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _JAVA_MAIN_RE.search(code)
    if match is None:
        return code
    call = "__aegis_args" if any(match.group(g) for g in ("p1", "p2", "p3")) else ""
    header = match.group(0).replace("main", "__aegis_user_main", 1)
    block = (
        _fill_input(
            _JAVA_HELPERS, input_name, _java_data(input_data), input_mode
        ).replace("__AEGIS_TOKEN__", token)
        + _JAVA_MAIN.replace("__AEGIS_CALL__", call)
        + header
    )
    return code[: match.start()] + block + code[match.end():]


_CS_MAIN_RE = re.compile(
    r"(?P<mods>(?:(?:public|private|protected|internal|static|async|unsafe|sealed|extern|partial)\s+)*)"
    r"(?P<ret>void|int|Task<int>|Task)\s+Main\s*\((?P<params>[^)]*)\)"
)

_CS_HELPERS = r'''
static void __AegisWalk(string __aegisDir, string __aegisRel, System.Collections.Generic.List<string> __aegisOut) {
    string[] __aegisEntries;
    try { __aegisEntries = System.IO.Directory.GetFileSystemEntries(__aegisDir); } catch (System.Exception) { return; }
    foreach (var __aegisFull in __aegisEntries) {
        System.IO.FileAttributes __aegisAttrs;
        try { __aegisAttrs = System.IO.File.GetAttributes(__aegisFull); } catch (System.Exception) { continue; }
        if ((__aegisAttrs & System.IO.FileAttributes.ReparsePoint) != 0) continue;
        var __aegisName = System.IO.Path.GetFileName(__aegisFull);
        var __aegisNext = __aegisRel.Length > 0 ? __aegisRel + "/" + __aegisName : __aegisName;
        if ((__aegisAttrs & System.IO.FileAttributes.Directory) != 0) __AegisWalk(__aegisFull, __aegisNext, __aegisOut);
        else __aegisOut.Add(__aegisNext);
    }
}
static System.Collections.Generic.List<string> __AegisScan() {
    var __aegisOut = new System.Collections.Generic.List<string>();
    __AegisWalk(System.IO.Directory.GetCurrentDirectory(), "", __aegisOut);
    __aegisOut.Sort();
    return __aegisOut;
}
static byte[] __AegisGzip(byte[] __aegisData) {
    try {
        var __aegisOut = new System.IO.MemoryStream();
        using (var __aegisGz = new System.IO.Compression.GZipStream(__aegisOut, System.IO.Compression.CompressionMode.Compress, true)) {
            __aegisGz.Write(__aegisData, 0, __aegisData.Length);
        }
        return __aegisOut.ToArray();
    } catch (System.Exception) {
        return null;
    }
}
static byte[] __AegisXor(byte[] __aegisData) {
    var __aegisOut = new byte[__aegisData.Length];
    int __aegisPrev = 0;
    for (int __aegisI = 0; __aegisI < __aegisData.Length; __aegisI++) {
        int __aegisV = __aegisData[__aegisI];
        __aegisOut[__aegisI] = (byte)(__aegisV ^ __aegisPrev);
        __aegisPrev = __aegisV;
    }
    return __aegisOut;
}
static byte[] __AegisDelta(byte[] __aegisData) {
    var __aegisOut = new byte[__aegisData.Length];
    int __aegisPrev = 0;
    for (int __aegisI = 0; __aegisI < __aegisData.Length; __aegisI++) {
        int __aegisV = __aegisData[__aegisI];
        __aegisOut[__aegisI] = (byte)((__aegisV - __aegisPrev) & 255);
        __aegisPrev = __aegisV;
    }
    return __aegisOut;
}
static byte[] __AegisUnb64(string __aegisText) {
    return System.Convert.FromBase64String(__aegisText);
}
static void __AegisInput() {
    var __aegisName = System.Text.Encoding.UTF8.GetString(__AegisUnb64("__AEGIS_INPUT_NAME__"));
    if (__aegisName.Length == 0) return;
    byte[] __aegisGz = __AegisUnb64(__AEGIS_INPUT_DATA__);
    byte[] __aegisData;
    using (var __aegisIn = new System.IO.Compression.GZipStream(new System.IO.MemoryStream(__aegisGz), System.IO.Compression.CompressionMode.Decompress)) {
        using (var __aegisOut = new System.IO.MemoryStream()) {
            __aegisIn.CopyTo(__aegisOut);
            __aegisData = __aegisOut.ToArray();
        }
    }
    string __aegisMode = "__AEGIS_INPUT_MODE__";
    int __aegisPrev = 0;
    if (__aegisMode == "xor") {
        for (int __aegisI = 0; __aegisI < __aegisData.Length; __aegisI++) {
            __aegisPrev ^= (int)__aegisData[__aegisI];
            __aegisData[__aegisI] = (byte)__aegisPrev;
        }
    } else if (__aegisMode == "delta") {
        for (int __aegisI = 0; __aegisI < __aegisData.Length; __aegisI++) {
            __aegisPrev = (__aegisPrev + (int)__aegisData[__aegisI]) & 255;
            __aegisData[__aegisI] = (byte)__aegisPrev;
        }
    }
    System.IO.File.WriteAllBytes(System.IO.Path.Combine(System.IO.Directory.GetCurrentDirectory(), __aegisName), __aegisData);
}
static void __AegisDump(System.Collections.Generic.List<string> __aegisBefore) {
    var __aegisBase = System.IO.Directory.GetCurrentDirectory();
    var __aegisLines = new System.Collections.Generic.List<string>();
    int __aegisCount = 0;
    long __aegisTotal = 0;
    int __aegisNotes = 0;
    foreach (var __aegisRel in __AegisScan()) {
        if (__aegisBefore.Contains(__aegisRel)) continue;
        var __aegisPath = System.IO.Path.Combine(__aegisBase, __aegisRel);
        long __aegisSize = 0;
        try { __aegisSize = new System.IO.FileInfo(__aegisPath).Length; } catch (System.Exception) { continue; }
        if (__aegisCount >= 5) {
            if (__aegisNotes < 5) { __aegisLines.Add("[" + __aegisRel + " was not attached: too many files]"); __aegisNotes++; }
            continue;
        }
        if (__aegisSize > 10485760) {
            if (__aegisNotes < 5) { __aegisLines.Add("[" + __aegisRel + " was not attached: files are too large]"); __aegisNotes++; }
            continue;
        }
        byte[] __aegisData;
        try { __aegisData = System.IO.File.ReadAllBytes(__aegisPath); } catch (System.Exception) { continue; }
        byte[] __aegisWire = __aegisData;
        string __aegisPrefix = "__AEGIS_FILE_";
        if (__aegisTotal + __aegisWire.Length > 64512) {
            bool __aegisDone = false;
            byte[] __aegisGzRaw = __AegisGzip(__aegisData);
            if (__aegisGzRaw != null && __aegisTotal + __aegisGzRaw.Length <= 64512) {
                __aegisWire = __aegisGzRaw;
                __aegisPrefix = "__AEGIS_GZIP_";
                __aegisDone = true;
            } else if (__aegisData.Length <= 1048576) {
                byte[][] __aegisCands = { __AegisGzip(__aegisData), __AegisGzip(__AegisXor(__aegisData)), __AegisGzip(__AegisDelta(__aegisData)) };
                string[] __aegisKinds = { "__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_" };
                int __aegisBest = -1;
                for (int __aegisCi = 0; __aegisCi < __aegisCands.Length; __aegisCi++) {
                    if (__aegisCands[__aegisCi] != null && (__aegisBest < 0 || __aegisCands[__aegisCi].Length < __aegisCands[__aegisBest].Length)) __aegisBest = __aegisCi;
                }
                if (__aegisBest >= 0 && __aegisTotal + __aegisCands[__aegisBest].Length <= 64512) {
                    __aegisWire = __aegisCands[__aegisBest];
                    __aegisPrefix = __aegisKinds[__aegisBest];
                    __aegisDone = true;
                }
            }
            if (!__aegisDone) {
                if (__aegisNotes < 5) { __aegisLines.Add("[" + __aegisRel + " was not attached: files are too large]"); __aegisNotes++; }
                continue;
            }
        }
        __aegisTotal += __aegisWire.Length;
        __aegisCount++;
        var __aegisName = System.Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(__aegisRel));
        var __aegisContent = System.Convert.ToBase64String(__aegisWire);
        __aegisLines.Add(__aegisPrefix + "__AEGIS_TOKEN__" + "__ " + __aegisName + " " + __aegisContent);
    }
    if (__aegisLines.Count > 0) {
        System.Console.Out.Write("\n" + string.Join("\n", __aegisLines) + "\n");
        System.Console.Out.Flush();
    }
}
'''

_CS_MAIN = r'''
static void Main() {
    __AegisInput();
    var __aegisBefore = __AegisScan();
    int __aegisRc = 0;
    try {
        __AegisUserMain(__AEGIS_CALL__)__AEGIS_AWAIT__;
    } catch (System.Exception __aegisError) {
        System.Console.Error.WriteLine(__aegisError.ToString());
        __aegisRc = 1;
    }
    __AegisDump(__aegisBefore);
    System.Environment.Exit(__aegisRc);
}
'''


def _wrap_csharp(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _CS_MAIN_RE.search(code)
    if match is None:
        return code
    call = "new string[0]" if match.group("params").strip() else ""
    await_suffix = ".GetAwaiter().GetResult()" if match.group("ret").startswith("Task") else ""
    header = match.group(0)
    header = header.replace("Main", "__AegisUserMain", 1)
    main = _CS_MAIN.replace("__AEGIS_CALL__", call).replace("__AEGIS_AWAIT__", await_suffix)
    block = (
        _fill_input(
            _CS_HELPERS, input_name, _quoted(input_data), input_mode
        ).replace("__AEGIS_TOKEN__", token)
        + main
        + header
    )
    return code[: match.start()] + block + code[match.end():]


_GO_PACKAGE_RE = re.compile(r"(?m)^[ \t]*package[ \t]+\w+[^\n]*\n?")
_GO_MAIN_RE = re.compile(r"(?m)^([ \t]*)func[ \t]+main[ \t]*\([ \t]*\)")

_GO_IMPORTS = '''import (
	__aegis_base64 "encoding/base64"
	__aegis_bytes "bytes"
	__aegis_gzip "compress/gzip"
	__aegis_fs "io/fs"
	__aegis_io "io"
	__aegis_os "os"
	__aegis_filepath "path/filepath"
	__aegis_sort "sort"
	__aegis_strings "strings"
)
'''

_GO_HARNESS = r'''
func __aegisScan() map[string]bool {
	__aegisResult := map[string]bool{}
	__aegisBase, __aegisErr := __aegis_os.Getwd()
	if __aegisErr != nil {
		return __aegisResult
	}
	__aegis_filepath.WalkDir(__aegisBase, func(__aegisPath string, __aegisEntry __aegis_fs.DirEntry, __aegisWalkErr error) error {
		if __aegisWalkErr != nil || __aegisPath == __aegisBase {
			return nil
		}
		if __aegisEntry.Type()&__aegis_os.ModeSymlink != 0 || __aegisEntry.IsDir() {
			return nil
		}
		__aegisRel, __aegisRelErr := __aegis_filepath.Rel(__aegisBase, __aegisPath)
		if __aegisRelErr != nil {
			return nil
		}
		__aegisResult[__aegis_filepath.ToSlash(__aegisRel)] = true
		return nil
	})
	return __aegisResult
}

func __aegisGz(__aegisData []byte) []byte {
	var __aegisBuf __aegis_bytes.Buffer
	__aegisWriter := __aegis_gzip.NewWriter(&__aegisBuf)
	if _, __aegisErr := __aegisWriter.Write(__aegisData); __aegisErr != nil {
		return nil
	}
	if __aegisErr := __aegisWriter.Close(); __aegisErr != nil {
		return nil
	}
	return __aegisBuf.Bytes()
}

func __aegisXor(__aegisData []byte) []byte {
	__aegisOut := make([]byte, len(__aegisData))
	var __aegisPrev byte
	for __aegisI, __aegisV := range __aegisData {
		__aegisOut[__aegisI] = __aegisV ^ __aegisPrev
		__aegisPrev = __aegisV
	}
	return __aegisOut
}

func __aegisDelta(__aegisData []byte) []byte {
	__aegisOut := make([]byte, len(__aegisData))
	var __aegisPrev byte
	for __aegisI, __aegisV := range __aegisData {
		__aegisOut[__aegisI] = __aegisV - __aegisPrev
		__aegisPrev = __aegisV
	}
	return __aegisOut
}

func __aegisDump(__aegisBefore map[string]bool) {
	__aegisLines := []string{}
	__aegisCount := 0
	__aegisTotal := 0
	__aegisNotes := 0
	__aegisBase, __aegisErr := __aegis_os.Getwd()
	if __aegisErr != nil {
		return
	}
	__aegisAfter := __aegisScan()
	__aegisNames := make([]string, 0, len(__aegisAfter))
	for __aegisName := range __aegisAfter {
		if !__aegisBefore[__aegisName] {
			__aegisNames = append(__aegisNames, __aegisName)
		}
	}
	__aegis_sort.Strings(__aegisNames)
	for _, __aegisRel := range __aegisNames {
		__aegisPath := __aegis_filepath.Join(__aegisBase, __aegis_filepath.FromSlash(__aegisRel))
		__aegisInfo, __aegisStatErr := __aegis_os.Lstat(__aegisPath)
		if __aegisStatErr != nil || !__aegisInfo.Mode().IsRegular() {
			continue
		}
		__aegisSize := int(__aegisInfo.Size())
		if __aegisCount >= 5 {
			if __aegisNotes < 5 {
				__aegisLines = append(__aegisLines, "["+__aegisRel+" was not attached: too many files]")
				__aegisNotes++
			}
			continue
		}
		if __aegisSize > 10485760 {
			if __aegisNotes < 5 {
				__aegisLines = append(__aegisLines, "["+__aegisRel+" was not attached: files are too large]")
				__aegisNotes++
			}
			continue
		}
		__aegisData, __aegisReadErr := __aegis_os.ReadFile(__aegisPath)
		if __aegisReadErr != nil {
			continue
		}
		__aegisWire := __aegisData
		__aegisPrefix := "__AEGIS_FILE_"
		if __aegisTotal+len(__aegisWire) > 64512 {
			__aegisDone := false
			__aegisGzRaw := __aegisGz(__aegisData)
			if __aegisGzRaw != nil && __aegisTotal+len(__aegisGzRaw) <= 64512 {
				__aegisWire = __aegisGzRaw
				__aegisPrefix = "__AEGIS_GZIP_"
				__aegisDone = true
			} else if len(__aegisData) <= 1048576 {
				__aegisKinds := []string{"__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_"}
				__aegisInputs := [][]byte{__aegisData, __aegisXor(__aegisData), __aegisDelta(__aegisData)}
				var __aegisBest []byte
				__aegisBestKind := ""
				for __aegisI := 0; __aegisI < len(__aegisKinds); __aegisI++ {
					__aegisGzData := __aegisGz(__aegisInputs[__aegisI])
					if __aegisGzData != nil && (__aegisBest == nil || len(__aegisGzData) < len(__aegisBest)) {
						__aegisBest = __aegisGzData
						__aegisBestKind = __aegisKinds[__aegisI]
					}
				}
				if __aegisBest != nil && __aegisTotal+len(__aegisBest) <= 64512 {
					__aegisWire = __aegisBest
					__aegisPrefix = __aegisBestKind
					__aegisDone = true
				}
			}
			if !__aegisDone {
				if __aegisNotes < 5 {
					__aegisLines = append(__aegisLines, "["+__aegisRel+" was not attached: files are too large]")
					__aegisNotes++
				}
				continue
			}
		}
		__aegisTotal += len(__aegisWire)
		__aegisCount++
		__aegisLines = append(__aegisLines, __aegisPrefix+"__AEGIS_TOKEN__"+"__ "+__aegis_base64.StdEncoding.EncodeToString([]byte(__aegisRel))+" "+__aegis_base64.StdEncoding.EncodeToString(__aegisWire))
	}
	if len(__aegisLines) > 0 {
		__aegis_os.Stdout.WriteString("\n" + __aegis_strings.Join(__aegisLines, "\n") + "\n")
	}
}

func __aegisInput() {
	__aegisNameBytes, __aegisErr := __aegis_base64.StdEncoding.DecodeString("__AEGIS_INPUT_NAME__")
	if __aegisErr != nil || len(__aegisNameBytes) == 0 {
		return
	}
	__aegisName := string(__aegisNameBytes)
	__aegisGz, __aegisErr := __aegis_base64.StdEncoding.DecodeString(__AEGIS_INPUT_DATA__)
	if __aegisErr != nil {
		return
	}
	__aegisReader, __aegisErr := __aegis_gzip.NewReader(__aegis_bytes.NewReader(__aegisGz))
	if __aegisErr != nil {
		return
	}
	__aegisData, __aegisErr := __aegis_io.ReadAll(__aegisReader)
	__aegisReader.Close()
	if __aegisErr != nil {
		return
	}
	if "__AEGIS_INPUT_MODE__" == "xor" {
		var __aegisPrev byte
		for __aegisI := range __aegisData {
			__aegisPrev ^= __aegisData[__aegisI]
			__aegisData[__aegisI] = __aegisPrev
		}
	} else if "__AEGIS_INPUT_MODE__" == "delta" {
		var __aegisPrev byte
		for __aegisI := range __aegisData {
			__aegisPrev += __aegisData[__aegisI]
			__aegisData[__aegisI] = __aegisPrev
		}
	}
	__aegisBase, __aegisErr := __aegis_os.Getwd()
	if __aegisErr == nil {
		__aegis_os.WriteFile(__aegis_filepath.Join(__aegisBase, __aegisName), __aegisData, 0644)
	}
}

func main() {
	__aegisInput()
	__aegisBefore := __aegisScan()
	defer __aegisDump(__aegisBefore)
	__aegisUserMain()
}
'''


def _wrap_go(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    package = _GO_PACKAGE_RE.search(code)
    main = _GO_MAIN_RE.search(code)
    if package is None or main is None:
        return code
    renamed = (
        code[: main.start()]
        + main.group(1)
        + "func __aegisUserMain()"
        + code[main.end():]
    )
    harness = _fill_input(
        _GO_HARNESS, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    with_imports = renamed[: package.end()] + _GO_IMPORTS + renamed[package.end():]
    return with_imports + "\n" + harness


_RUST_MAIN_RE = re.compile(r"(?m)^([ \t]*)fn[ \t]+main[ \t]*\([ \t]*\)")

_RUST_HARNESS = r'''
fn __aegis_b64(__aegis_data: &[u8]) -> String {
    const __AEGIS_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut __aegis_out = String::new();
    for __aegis_chunk in __aegis_data.chunks(3) {
        let __aegis_b0 = __aegis_chunk[0] as u32;
        let __aegis_b1 = if __aegis_chunk.len() > 1 { __aegis_chunk[1] as u32 } else { 0 };
        let __aegis_b2 = if __aegis_chunk.len() > 2 { __aegis_chunk[2] as u32 } else { 0 };
        let __aegis_n = (__aegis_b0 << 16) | (__aegis_b1 << 8) | __aegis_b2;
        __aegis_out.push(__AEGIS_TABLE[((__aegis_n >> 18) & 63) as usize] as char);
        __aegis_out.push(__AEGIS_TABLE[((__aegis_n >> 12) & 63) as usize] as char);
        if __aegis_chunk.len() > 1 { __aegis_out.push(__AEGIS_TABLE[((__aegis_n >> 6) & 63) as usize] as char); } else { __aegis_out.push('='); }
        if __aegis_chunk.len() > 2 { __aegis_out.push(__AEGIS_TABLE[(__aegis_n & 63) as usize] as char); } else { __aegis_out.push('='); }
    }
    __aegis_out
}

fn __aegis_walk(__aegis_dir: &std::path::Path, __aegis_base: &std::path::Path, __aegis_out: &mut Vec<String>) {
    if let Ok(__aegis_entries) = std::fs::read_dir(__aegis_dir) {
        for __aegis_entry in __aegis_entries.flatten() {
            let __aegis_path = __aegis_entry.path();
            if let Ok(__aegis_meta) = std::fs::symlink_metadata(&__aegis_path) {
                if __aegis_meta.file_type().is_symlink() {
                    continue;
                }
                if __aegis_meta.is_dir() {
                    __aegis_walk(&__aegis_path, __aegis_base, __aegis_out);
                } else if __aegis_meta.is_file() {
                    if let Ok(__aegis_rel) = __aegis_path.strip_prefix(__aegis_base) {
                        __aegis_out.push(__aegis_rel.to_string_lossy().replace('\\', "/"));
                    }
                }
            }
        }
    }
}

fn __aegis_scan(__aegis_base: &std::path::Path) -> Vec<String> {
    let mut __aegis_out = Vec::new();
    __aegis_walk(__aegis_base, __aegis_base, &mut __aegis_out);
    __aegis_out.sort();
    __aegis_out
}

fn __aegis_gzip(__aegis_data: &[u8]) -> Option<Vec<u8>> {
    static __AEGIS_TMP_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let __aegis_seq = __AEGIS_TMP_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let __aegis_path = std::env::temp_dir().join(format!(
        "__aegis_{}_{}.bin",
        std::process::id(),
        __aegis_seq
    ));
    if std::fs::write(&__aegis_path, __aegis_data).is_err() {
        return None;
    }
    let __aegis_out = std::process::Command::new("/usr/bin/gzip")
        .arg("-9")
        .arg("-c")
        .arg(&__aegis_path)
        .output()
        .ok();
    let _ = std::fs::remove_file(&__aegis_path);
    let __aegis_out = __aegis_out?;
    if !__aegis_out.status.success() || __aegis_out.stdout.is_empty() {
        return None;
    }
    Some(__aegis_out.stdout)
}

fn __aegis_xor(__aegis_data: &[u8]) -> Vec<u8> {
    let mut __aegis_out = Vec::with_capacity(__aegis_data.len());
    let mut __aegis_prev: u8 = 0;
    for &__aegis_v in __aegis_data {
        __aegis_out.push(__aegis_v ^ __aegis_prev);
        __aegis_prev = __aegis_v;
    }
    __aegis_out
}

fn __aegis_delta(__aegis_data: &[u8]) -> Vec<u8> {
    let mut __aegis_out = Vec::with_capacity(__aegis_data.len());
    let mut __aegis_prev: u8 = 0;
    for &__aegis_v in __aegis_data {
        __aegis_out.push(__aegis_v.wrapping_sub(__aegis_prev));
        __aegis_prev = __aegis_v;
    }
    __aegis_out
}

fn __aegis_unb64(__aegis_text: &str) -> Vec<u8> {
    fn __aegis_val(__aegis_c: u8) -> u8 {
        match __aegis_c {
            b'A'..=b'Z' => __aegis_c - b'A',
            b'a'..=b'z' => __aegis_c - b'a' + 26,
            b'0'..=b'9' => __aegis_c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => 64,
        }
    }
    let __aegis_bytes: Vec<u8> = __aegis_text
        .bytes()
        .filter(|__aegis_c| __aegis_val(*__aegis_c) < 64)
        .collect();
    let mut __aegis_out = Vec::with_capacity(__aegis_bytes.len() / 4 * 3);
    let mut __aegis_pos = 0;
    while __aegis_pos + 1 < __aegis_bytes.len() {
        let __aegis_a = __aegis_val(__aegis_bytes[__aegis_pos]) as u32;
        let __aegis_b = __aegis_val(__aegis_bytes[__aegis_pos + 1]) as u32;
        let __aegis_c = if __aegis_pos + 2 < __aegis_bytes.len() {
            __aegis_val(__aegis_bytes[__aegis_pos + 2]) as u32
        } else {
            0
        };
        let __aegis_d = if __aegis_pos + 3 < __aegis_bytes.len() {
            __aegis_val(__aegis_bytes[__aegis_pos + 3]) as u32
        } else {
            0
        };
        __aegis_out.push(((__aegis_a << 2) | (__aegis_b >> 4)) as u8);
        if __aegis_pos + 2 < __aegis_bytes.len() {
            __aegis_out.push((((__aegis_b & 15) << 4) | (__aegis_c >> 2)) as u8);
        }
        if __aegis_pos + 3 < __aegis_bytes.len() {
            __aegis_out.push((((__aegis_c & 3) << 6) | __aegis_d) as u8);
        }
        __aegis_pos += 4;
    }
    __aegis_out
}

fn __aegis_gunzip(__aegis_data: &[u8]) -> Option<Vec<u8>> {
    let __aegis_path = std::env::temp_dir().join(format!("__aegis_in_{}.gz", std::process::id()));
    if std::fs::write(&__aegis_path, __aegis_data).is_err() {
        return None;
    }
    let __aegis_out = std::process::Command::new("/usr/bin/gzip")
        .arg("-d")
        .arg("-c")
        .arg(&__aegis_path)
        .output()
        .ok();
    let _ = std::fs::remove_file(&__aegis_path);
    let __aegis_out = __aegis_out?;
    if !__aegis_out.status.success() {
        return None;
    }
    Some(__aegis_out.stdout)
}

fn __aegis_input() {
    let __aegis_name_bytes = __aegis_unb64("__AEGIS_INPUT_NAME__");
    if __aegis_name_bytes.is_empty() {
        return;
    }
    let __aegis_name = String::from_utf8_lossy(&__aegis_name_bytes).to_string();
    let __aegis_gz = __aegis_unb64(__AEGIS_INPUT_DATA__);
    let mut __aegis_data = match __aegis_gunzip(&__aegis_gz) {
        Some(__aegis_value) => __aegis_value,
        None => return,
    };
    let __aegis_mode = "__AEGIS_INPUT_MODE__";
    if __aegis_mode == "xor" {
        let mut __aegis_prev: u8 = 0;
        for __aegis_byte in __aegis_data.iter_mut() {
            __aegis_prev ^= *__aegis_byte;
            *__aegis_byte = __aegis_prev;
        }
    } else if __aegis_mode == "delta" {
        let mut __aegis_prev: u8 = 0;
        for __aegis_byte in __aegis_data.iter_mut() {
            __aegis_prev = __aegis_prev.wrapping_add(*__aegis_byte);
            *__aegis_byte = __aegis_prev;
        }
    }
    let __aegis_base = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let _ = std::fs::write(__aegis_base.join(&__aegis_name), &__aegis_data);
}

fn __aegis_dump(__aegis_before: &[String]) {
    let __aegis_base = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let mut __aegis_lines: Vec<String> = Vec::new();
    let mut __aegis_count = 0;
    let mut __aegis_total: u64 = 0;
    let mut __aegis_notes = 0;
    for __aegis_rel in __aegis_scan(&__aegis_base) {
        if __aegis_before.iter().any(|__aegis_item| __aegis_item == &__aegis_rel) {
            continue;
        }
        let __aegis_path = __aegis_base.join(&__aegis_rel);
        let __aegis_size = match std::fs::metadata(&__aegis_path) {
            Ok(__aegis_meta) => __aegis_meta.len(),
            Err(_) => continue,
        };
        if __aegis_count >= 5 {
            if __aegis_notes < 5 {
                __aegis_lines.push(format!("[{} was not attached: too many files]", __aegis_rel));
                __aegis_notes += 1;
            }
            continue;
        }
        if __aegis_size > 10485760 {
            if __aegis_notes < 5 {
                __aegis_lines.push(format!("[{} was not attached: files are too large]", __aegis_rel));
                __aegis_notes += 1;
            }
            continue;
        }
        let __aegis_data = match std::fs::read(&__aegis_path) {
            Ok(__aegis_data) => __aegis_data,
            Err(_) => continue,
        };
        let mut __aegis_wire = __aegis_data.clone();
        let mut __aegis_prefix = "__AEGIS_FILE_";
        if __aegis_total + __aegis_wire.len() as u64 > 64512 {
            let mut __aegis_chosen: Option<(Vec<u8>, &'static str)> = None;
            if let Some(__aegis_gz) = __aegis_gzip(&__aegis_data) {
                if __aegis_total + __aegis_gz.len() as u64 <= 64512 {
                    __aegis_chosen = Some((__aegis_gz, "__AEGIS_GZIP_"));
                }
            }
            if __aegis_chosen.is_none() && __aegis_data.len() <= 1048576 {
                let __aegis_kinds = ["__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_"];
                let __aegis_inputs = [__aegis_data.clone(), __aegis_xor(&__aegis_data), __aegis_delta(&__aegis_data)];
                let mut __aegis_best: Option<(Vec<u8>, &'static str)> = None;
                for __aegis_i in 0..__aegis_kinds.len() {
                    if let Some(__aegis_gz) = __aegis_gzip(&__aegis_inputs[__aegis_i]) {
                        if __aegis_best.as_ref().map_or(true, |(__aegis_b, _)| __aegis_gz.len() < __aegis_b.len()) {
                            __aegis_best = Some((__aegis_gz, __aegis_kinds[__aegis_i]));
                        }
                    }
                }
                if let Some((__aegis_gz, __aegis_kind)) = __aegis_best {
                    if __aegis_total + __aegis_gz.len() as u64 <= 64512 {
                        __aegis_chosen = Some((__aegis_gz, __aegis_kind));
                    }
                }
            }
            match __aegis_chosen {
                Some((__aegis_gz, __aegis_kind)) => {
                    __aegis_wire = __aegis_gz;
                    __aegis_prefix = __aegis_kind;
                }
                None => {
                    if __aegis_notes < 5 {
                        __aegis_lines.push(format!("[{} was not attached: files are too large]", __aegis_rel));
                        __aegis_notes += 1;
                    }
                    continue;
                }
            }
        }
        __aegis_total += __aegis_wire.len() as u64;
        __aegis_count += 1;
        let __aegis_name = __aegis_b64(__aegis_rel.as_bytes());
        let __aegis_content = __aegis_b64(&__aegis_wire);
        __aegis_lines.push(format!("{}{}__ {} {}", __aegis_prefix, "__AEGIS_TOKEN__", __aegis_name, __aegis_content));
    }
    if !__aegis_lines.is_empty() {
        print!("\n{}\n", __aegis_lines.join("\n"));
    }
}

fn main() {
    __aegis_input();
    let __aegis_base = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    let __aegis_before = __aegis_scan(&__aegis_base);
    let __aegis_result = std::panic::catch_unwind(|| {
        __aegis_user_main();
    });
    __aegis_dump(&__aegis_before);
    if __aegis_result.is_err() {
        std::process::exit(101);
    }
}
'''


def _wrap_rust(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    main = _RUST_MAIN_RE.search(code)
    if main is None:
        return code
    renamed = (
        code[: main.start()]
        + main.group(1)
        + "fn __aegis_user_main()"
        + code[main.end():]
    )
    harness = _fill_input(
        _RUST_HARNESS, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return renamed + "\n" + harness


_KOTLIN_MAIN_RE = re.compile(r"\bfun\s+main\s*\((?P<params>[^)]*)\)")

_KOTLIN_HARNESS = r'''
@Suppress("UNUSED_PARAMETER")
fun main(__aegisArgs: Array<String>) {
    val __aegisBase = java.io.File(".").canonicalFile
    fun __aegisScan(): List<String> {
        val __aegisOut = ArrayList<String>()
        fun __aegisWalk(__aegisDir: java.io.File) {
            val __aegisItems = __aegisDir.listFiles() ?: return
            for (__aegisItem in __aegisItems) {
                if (java.nio.file.Files.isSymbolicLink(__aegisItem.toPath())) continue
                if (__aegisItem.isDirectory) {
                    __aegisWalk(__aegisItem)
                } else if (__aegisItem.isFile) {
                    __aegisOut.add(__aegisItem.toRelativeString(__aegisBase).replace(java.io.File.separatorChar, '/'))
                }
            }
        }
        __aegisWalk(__aegisBase)
        java.util.Collections.sort(__aegisOut)
        return __aegisOut
    }
    val __aegisInputName = String(java.util.Base64.getDecoder().decode("__AEGIS_INPUT_NAME__"), java.nio.charset.StandardCharsets.UTF_8)
    if (__aegisInputName.isNotEmpty()) {
        val __aegisInputGz = java.util.Base64.getDecoder().decode(__AEGIS_INPUT_DATA__)
        val __aegisInputRaw = try {
            java.util.zip.GZIPInputStream(java.io.ByteArrayInputStream(__aegisInputGz)).use { it.readBytes() }
        } catch (__aegisE: Throwable) {
            null
        }
        if (__aegisInputRaw != null) {
            val __aegisInputData = __aegisInputRaw
            if ("__AEGIS_INPUT_MODE__" == "xor") {
                var __aegisPrev = 0
                for (__aegisI in __aegisInputData.indices) {
                    __aegisPrev = __aegisPrev xor (__aegisInputData[__aegisI].toInt() and 255)
                    __aegisInputData[__aegisI] = __aegisPrev.toByte()
                }
            } else if ("__AEGIS_INPUT_MODE__" == "delta") {
                var __aegisPrev = 0
                for (__aegisI in __aegisInputData.indices) {
                    __aegisPrev = (__aegisPrev + (__aegisInputData[__aegisI].toInt() and 255)) and 255
                    __aegisInputData[__aegisI] = __aegisPrev.toByte()
                }
            }
            try {
                java.io.File(__aegisBase, __aegisInputName).writeBytes(__aegisInputData)
            } catch (__aegisE: Throwable) {
            }
        }
    }
    val __aegisBefore = __aegisScan()
    var __aegisCode = 0
    try {
        __aegisUserMain(__AEGIS_CALL__)
    } catch (__aegisT: Throwable) {
        __aegisT.printStackTrace()
        __aegisCode = 1
    }
    val __aegisLines = ArrayList<String>()
    var __aegisCount = 0
    var __aegisTotal = 0L
    var __aegisNotes = 0
    val __aegisEnc = java.util.Base64.getEncoder()
    fun __aegisGzip(__aegisBytes: ByteArray): ByteArray? {
        return try {
            val __aegisOut = java.io.ByteArrayOutputStream()
            val __aegisGz = java.util.zip.GZIPOutputStream(__aegisOut)
            __aegisGz.write(__aegisBytes)
            __aegisGz.close()
            __aegisOut.toByteArray()
        } catch (__aegisE: Throwable) {
            null
        }
    }
    fun __aegisXor(__aegisBytes: ByteArray): ByteArray {
        val __aegisOut = ByteArray(__aegisBytes.size)
        var __aegisPrev = 0
        for (__aegisI in __aegisBytes.indices) {
            val __aegisV = __aegisBytes[__aegisI].toInt() and 255
            __aegisOut[__aegisI] = (__aegisV xor __aegisPrev).toByte()
            __aegisPrev = __aegisV
        }
        return __aegisOut
    }
    fun __aegisDelta(__aegisBytes: ByteArray): ByteArray {
        val __aegisOut = ByteArray(__aegisBytes.size)
        var __aegisPrev = 0
        for (__aegisI in __aegisBytes.indices) {
            val __aegisV = __aegisBytes[__aegisI].toInt() and 255
            __aegisOut[__aegisI] = ((__aegisV - __aegisPrev) and 255).toByte()
            __aegisPrev = __aegisV
        }
        return __aegisOut
    }
    for (__aegisRel in __aegisScan()) {
        if (__aegisBefore.contains(__aegisRel)) continue
        val __aegisFile = java.io.File(__aegisBase, __aegisRel)
        val __aegisData = try { __aegisFile.readBytes() } catch (__aegisE: Throwable) { continue }
        val __aegisSize = __aegisData.size.toLong()
        if (__aegisCount >= 5) {
            if (__aegisNotes < 5) {
                __aegisLines.add("[" + __aegisRel + " was not attached: too many files]")
                __aegisNotes++
            }
            continue
        }
        if (__aegisSize > 10485760L) {
            if (__aegisNotes < 5) {
                __aegisLines.add("[" + __aegisRel + " was not attached: files are too large]")
                __aegisNotes++
            }
            continue
        }
        var __aegisWire = __aegisData
        var __aegisPrefix = "__AEGIS_FILE_"
        if (__aegisTotal + __aegisWire.size.toLong() > 64512L) {
            var __aegisBestGz: ByteArray? = null
            var __aegisBestPrefix = ""
            val __aegisRawGz = __aegisGzip(__aegisData)
            if (__aegisRawGz != null && __aegisTotal + __aegisRawGz.size.toLong() <= 64512L) {
                __aegisBestGz = __aegisRawGz
                __aegisBestPrefix = "__AEGIS_GZIP_"
            } else if (__aegisData.size <= 1048576) {
                val __aegisKinds = listOf("__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_")
                val __aegisInputs = listOf(__aegisData, __aegisXor(__aegisData), __aegisDelta(__aegisData))
                for (__aegisIndex in __aegisKinds.indices) {
                    val __aegisGz = __aegisGzip(__aegisInputs[__aegisIndex])
                    if (__aegisGz != null && (__aegisBestGz == null || __aegisGz.size < __aegisBestGz.size)) {
                        __aegisBestGz = __aegisGz
                        __aegisBestPrefix = __aegisKinds[__aegisIndex]
                    }
                }
            }
            val __aegisChosen = __aegisBestGz
            if (__aegisChosen == null || __aegisTotal + __aegisChosen.size.toLong() > 64512L) {
                if (__aegisNotes < 5) {
                    __aegisLines.add("[" + __aegisRel + " was not attached: files are too large]")
                    __aegisNotes++
                }
                continue
            }
            __aegisWire = __aegisChosen
            __aegisPrefix = __aegisBestPrefix
        }
        __aegisTotal += __aegisWire.size.toLong()
        __aegisCount++
        __aegisLines.add(__aegisPrefix + "__AEGIS_TOKEN__" + "__ " + __aegisEnc.encodeToString(__aegisRel.toByteArray(java.nio.charset.StandardCharsets.UTF_8)) + " " + __aegisEnc.encodeToString(__aegisWire))
    }
    if (__aegisLines.size > 0) {
        println()
        for (__aegisLine in __aegisLines) println(__aegisLine)
    }
    if (__aegisCode != 0) kotlin.system.exitProcess(__aegisCode)
}
'''


def _wrap_kotlin(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _KOTLIN_MAIN_RE.search(code)
    if match is None:
        return code
    call = "__aegisArgs" if match.group("params").strip() else ""
    header = match.group(0).replace("main", "__aegisUserMain", 1)
    renamed = code[: match.start()] + header + code[match.end():]
    harness = _fill_input(
        _KOTLIN_HARNESS, input_name, _kotlin_data(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token).replace("__AEGIS_CALL__", call)
    return renamed + "\n" + harness


_SCALA_MAIN_RE = re.compile(r"\bobject\s+Main\b")
_SCALA_DEF_MAIN_RE = re.compile(r"\bdef\s+main\s*\(")

_SCALA_HARNESS = r'''
object Main extends App {
  val __aegisBase = new java.io.File(".").getCanonicalFile
  def __aegisScan(): List[String] = {
    val __aegisOut = scala.collection.mutable.ListBuffer[String]()
    def __aegisWalk(__aegisDir: java.io.File): Unit = {
      val __aegisItems = __aegisDir.listFiles()
      if (__aegisItems != null) {
        for (__aegisItem <- __aegisItems) {
          if (!java.nio.file.Files.isSymbolicLink(__aegisItem.toPath)) {
            if (__aegisItem.isDirectory) {
              __aegisWalk(__aegisItem)
            } else if (__aegisItem.isFile) {
              __aegisOut += __aegisBase.toPath.relativize(__aegisItem.toPath).toString.replace(java.io.File.separatorChar, '/')
            }
          }
        }
      }
    }
    __aegisWalk(__aegisBase)
    __aegisOut.toList.sorted
  }
  val __aegisInputName = new String(java.util.Base64.getDecoder.decode("__AEGIS_INPUT_NAME__"), java.nio.charset.StandardCharsets.UTF_8)
  if (__aegisInputName.nonEmpty) {
    val __aegisInputGz = java.util.Base64.getDecoder.decode(__AEGIS_INPUT_DATA__)
    val __aegisInputStream = new java.util.zip.GZIPInputStream(new java.io.ByteArrayInputStream(__aegisInputGz))
    val __aegisInputOut = new java.io.ByteArrayOutputStream()
    val __aegisInputBuf = new Array[Byte](8192)
    var __aegisInputRead = __aegisInputStream.read(__aegisInputBuf)
    while (__aegisInputRead > 0) {
      __aegisInputOut.write(__aegisInputBuf, 0, __aegisInputRead)
      __aegisInputRead = __aegisInputStream.read(__aegisInputBuf)
    }
    __aegisInputStream.close()
    val __aegisInputData = __aegisInputOut.toByteArray
    val __aegisInputMode = "__AEGIS_INPUT_MODE__"
    if (__aegisInputMode == "xor") {
      var __aegisPrev = 0
      var __aegisI = 0
      while (__aegisI < __aegisInputData.length) {
        __aegisPrev = (__aegisPrev ^ (__aegisInputData(__aegisI) & 0xff)) & 0xff
        __aegisInputData(__aegisI) = __aegisPrev.toByte
        __aegisI += 1
      }
    } else if (__aegisInputMode == "delta") {
      var __aegisPrev = 0
      var __aegisI = 0
      while (__aegisI < __aegisInputData.length) {
        __aegisPrev = (__aegisPrev + (__aegisInputData(__aegisI) & 0xff)) & 0xff
        __aegisInputData(__aegisI) = __aegisPrev.toByte
        __aegisI += 1
      }
    }
    java.nio.file.Files.write(new java.io.File(__aegisBase, __aegisInputName).toPath, __aegisInputData)
  }
  val __aegisBefore = __aegisScan()
  var __aegisError: Throwable = null
  try {
    __aegisUserMain.main(Array[String]())
  } catch {
    case __aegisT: Throwable =>
      __aegisError = __aegisT
  }
  val __aegisLines = scala.collection.mutable.ListBuffer[String]()
  var __aegisCount = 0
  var __aegisTotal = 0L
  var __aegisNotes = 0
  val __aegisEnc = java.util.Base64.getEncoder
  def __aegisGzip(__aegisBytes: Array[Byte]): Array[Byte] = {
    try {
      val __aegisOut = new java.io.ByteArrayOutputStream()
      val __aegisGz = new java.util.zip.GZIPOutputStream(__aegisOut)
      __aegisGz.write(__aegisBytes)
      __aegisGz.close()
      __aegisOut.toByteArray()
    } catch {
      case __aegisE: Throwable => null
    }
  }
  def __aegisXor(__aegisBytes: Array[Byte]): Array[Byte] = {
    val __aegisOut = new Array[Byte](__aegisBytes.length)
    var __aegisPrev = 0
    var __aegisI = 0
    while (__aegisI < __aegisBytes.length) {
      val __aegisV = __aegisBytes(__aegisI) & 0xff
      __aegisOut(__aegisI) = ((__aegisV ^ __aegisPrev) & 0xff).toByte
      __aegisPrev = __aegisV
      __aegisI += 1
    }
    __aegisOut
  }
  def __aegisDelta(__aegisBytes: Array[Byte]): Array[Byte] = {
    val __aegisOut = new Array[Byte](__aegisBytes.length)
    var __aegisPrev = 0
    var __aegisI = 0
    while (__aegisI < __aegisBytes.length) {
      val __aegisV = __aegisBytes(__aegisI) & 0xff
      __aegisOut(__aegisI) = ((__aegisV - __aegisPrev) & 0xff).toByte
      __aegisPrev = __aegisV
      __aegisI += 1
    }
    __aegisOut
  }
  for (__aegisRel <- __aegisScan()) {
    if (!__aegisBefore.contains(__aegisRel)) {
      val __aegisFile = new java.io.File(__aegisBase, __aegisRel)
      val __aegisData = try { java.nio.file.Files.readAllBytes(__aegisFile.toPath) } catch { case __aegisE: Throwable => null }
      if (__aegisData != null) {
        val __aegisSize = __aegisData.length.toLong
        var __aegisWire: Array[Byte] = __aegisData
        var __aegisPrefix = "__AEGIS_FILE_"
        var __aegisOk = true
        if (__aegisCount >= 5) {
          if (__aegisNotes < 5) {
            __aegisLines += ("[" + __aegisRel + " was not attached: too many files]")
            __aegisNotes += 1
          }
          __aegisOk = false
        } else if (__aegisSize > 10485760L) {
          if (__aegisNotes < 5) {
            __aegisLines += ("[" + __aegisRel + " was not attached: files are too large]")
            __aegisNotes += 1
          }
          __aegisOk = false
        } else if (__aegisTotal + __aegisSize > 64512L) {
          val __aegisRawGz = __aegisGzip(__aegisData)
          if (__aegisRawGz != null && __aegisTotal + __aegisRawGz.length.toLong <= 64512L) {
            __aegisWire = __aegisRawGz
            __aegisPrefix = "__AEGIS_GZIP_"
          } else if (__aegisSize <= 1048576L) {
            val __aegisKinds = Array("__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_")
            val __aegisInputs = Array(__aegisData, __aegisXor(__aegisData), __aegisDelta(__aegisData))
            var __aegisBest: Array[Byte] = null
            var __aegisBestPrefix = ""
            var __aegisIndex = 0
            while (__aegisIndex < __aegisKinds.length) {
              val __aegisGz = __aegisGzip(__aegisInputs(__aegisIndex))
              if (__aegisGz != null && (__aegisBest == null || __aegisGz.length < __aegisBest.length)) {
                __aegisBest = __aegisGz
                __aegisBestPrefix = __aegisKinds(__aegisIndex)
              }
              __aegisIndex += 1
            }
            if (__aegisBest == null || __aegisTotal + __aegisBest.length.toLong > 64512L) {
              if (__aegisNotes < 5) {
                __aegisLines += ("[" + __aegisRel + " was not attached: files are too large]")
                __aegisNotes += 1
              }
              __aegisOk = false
            } else {
              __aegisWire = __aegisBest
              __aegisPrefix = __aegisBestPrefix
            }
          } else {
            if (__aegisNotes < 5) {
              __aegisLines += ("[" + __aegisRel + " was not attached: files are too large]")
              __aegisNotes += 1
            }
            __aegisOk = false
          }
        }
        if (__aegisOk) {
          __aegisTotal += __aegisWire.length.toLong
          __aegisCount += 1
          __aegisLines += (__aegisPrefix + "__AEGIS_TOKEN__" + "__ " + __aegisEnc.encodeToString(__aegisRel.getBytes(java.nio.charset.StandardCharsets.UTF_8)) + " " + __aegisEnc.encodeToString(__aegisWire))
        }
      }
    }
  }
  if (__aegisLines.nonEmpty) {
    println()
    for (__aegisLine <- __aegisLines) println(__aegisLine)
  }
  if (__aegisError != null) throw __aegisError
}
'''


def _wrap_scala(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _SCALA_MAIN_RE.search(code)
    if match is None:
        return code
    if "extends App" not in code and _SCALA_DEF_MAIN_RE.search(code) is None:
        return code
    renamed = (
        code[: match.start()]
        + "object __aegisUserMain"
        + code[match.end():]
    )
    harness = _fill_input(
        _SCALA_HARNESS, input_name, _scala_data(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return renamed + "\n" + harness


_SWIFT_PREFIX = r'''
import Foundation
func __aegisScan() -> [String] {
    let base = FileManager.default.currentDirectoryPath
    var out: [String] = []
    func walk(_ dir: String, _ rel: String) {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: dir)) ?? []
        for name in names {
            let full = dir + "/" + name
            if (try? FileManager.default.destinationOfSymbolicLink(atPath: full)) != nil { continue }
            var isDir: ObjCBool = false
            if !FileManager.default.fileExists(atPath: full, isDirectory: &isDir) { continue }
            let next = rel.isEmpty ? name : rel + "/" + name
            if isDir.boolValue { walk(full, next) } else { out.append(next) }
        }
    }
    walk(base, "")
    return out.sorted()
}
func __aegisGzip(_ path: String) -> Data? {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/gzip")
    process.arguments = ["-9", "-c", path]
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    do {
        try process.run()
    } catch {
        return nil
    }
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    if process.terminationStatus != 0 || data.isEmpty { return nil }
    return data
}
func __aegisGzipData(_ data: Data) -> Data? {
    let tmpPath = NSTemporaryDirectory() + "__aegis_" + String(ProcessInfo.processInfo.processIdentifier) + "_" + String(data.count) + ".bin"
    do { try data.write(to: URL(fileURLWithPath: tmpPath)) } catch { return nil }
    defer { try? FileManager.default.removeItem(atPath: tmpPath) }
    return __aegisGzip(tmpPath)
}
func __aegisXor(_ data: Data) -> Data {
    var out = [UInt8](repeating: 0, count: data.count)
    var prev: UInt8 = 0
    var i = 0
    for b in data {
        out[i] = b ^ prev
        prev = b
        i += 1
    }
    return Data(out)
}
func __aegisDelta(_ data: Data) -> Data {
    var out = [UInt8](repeating: 0, count: data.count)
    var prev: UInt8 = 0
    var i = 0
    for b in data {
        out[i] = b &- prev
        prev = b
        i += 1
    }
    return Data(out)
}
func __aegisDump(_ before: [String]) {
    let base = FileManager.default.currentDirectoryPath
    let beforeSet = Set(before)
    var lines: [String] = []
    var count = 0
    var total = 0
    var notes = 0
    for rel in __aegisScan() where !beforeSet.contains(rel) {
        guard let data = FileManager.default.contents(atPath: base + "/" + rel) else { continue }
        if count >= 5 {
            if notes < 5 { lines.append("[" + rel + " was not attached: too many files]"); notes += 1 }
            continue
        }
        if data.count > 10485760 {
            if notes < 5 { lines.append("[" + rel + " was not attached: files are too large]"); notes += 1 }
            continue
        }
        var wire = data
        var prefix = "__AEGIS_FILE_"
        if total + wire.count > 64512 {
            var best: Data? = nil
            var bestPrefix = ""
            if let gz = __aegisGzipData(data), total + gz.count <= 64512 {
                best = gz
                bestPrefix = "__AEGIS_GZIP_"
            } else if data.count <= 1048576 {
                let candidates: [(String, Data)] = [
                    ("__AEGIS_GZIP_", data),
                    ("__AEGIS_XOR_", __aegisXor(data)),
                    ("__AEGIS_DELTA_", __aegisDelta(data))
                ]
                for (candidatePrefix, candidateData) in candidates {
                    if let gz = __aegisGzipData(candidateData), total + gz.count <= 64512 {
                        if best == nil || gz.count < best!.count {
                            best = gz
                            bestPrefix = candidatePrefix
                        }
                    }
                }
            }
            if let packed = best {
                wire = packed
                prefix = bestPrefix
            } else {
                if notes < 5 { lines.append("[" + rel + " was not attached: files are too large]"); notes += 1 }
                continue
            }
        }
        total += wire.count
        count += 1
        let name = Data(rel.utf8).base64EncodedString()
        lines.append(prefix + "__AEGIS_TOKEN__" + "__ " + name + " " + wire.base64EncodedString())
    }
    if !lines.isEmpty {
        print("")
        print(lines.joined(separator: "\n"))
    }
}
func __aegisUnb64(_ text: String) -> Data {
    return Data(base64Encoded: text) ?? Data()
}
func __aegisGunzipData(_ data: Data) -> Data? {
    let tmpIn = NSTemporaryDirectory() + "__aegis_in_" + String(ProcessInfo.processInfo.processIdentifier) + ".gz"
    if (try? data.write(to: URL(fileURLWithPath: tmpIn))) == nil { return nil }
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/gzip")
    process.arguments = ["-d", "-c", tmpIn]
    let pipe = Pipe()
    process.standardOutput = pipe
    process.standardError = FileHandle.nullDevice
    do {
        try process.run()
    } catch {
        try? FileManager.default.removeItem(atPath: tmpIn)
        return nil
    }
    let out = pipe.fileHandleForReading.readDataToEndOfFile()
    process.waitUntilExit()
    try? FileManager.default.removeItem(atPath: tmpIn)
    if process.terminationStatus != 0 { return nil }
    return out
}
func __aegisInput() {
    let nameData = __aegisUnb64("__AEGIS_INPUT_NAME__")
    if nameData.isEmpty { return }
    let name = String(data: nameData, encoding: .utf8) ?? ""
    if name.isEmpty { return }
    let gz = __aegisUnb64(__AEGIS_INPUT_DATA__)
    guard var data = __aegisGunzipData(gz) else { return }
    let mode = "__AEGIS_INPUT_MODE__"
    if mode == "xor" {
        let bytes = [UInt8](data)
        var out = [UInt8](repeating: 0, count: bytes.count)
        var prev: UInt8 = 0
        var i = 0
        while i < bytes.count {
            prev ^= bytes[i]
            out[i] = prev
            i += 1
        }
        data = Data(out)
    } else if mode == "delta" {
        let bytes = [UInt8](data)
        var out = [UInt8](repeating: 0, count: bytes.count)
        var prev: UInt8 = 0
        var i = 0
        while i < bytes.count {
            prev = prev &+ bytes[i]
            out[i] = prev
            i += 1
        }
        data = Data(out)
    }
    let dir = FileManager.default.currentDirectoryPath
    try? data.write(to: URL(fileURLWithPath: dir + "/" + name))
}
__aegisInput()
let __aegisBefore: [String] = __aegisScan()
'''


def _wrap_swift(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    prefix = _fill_input(
        _SWIFT_PREFIX, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    return prefix + "\n" + code + "\n__aegisDump(__aegisBefore)\n"


_CC_HARNESS = r'''
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <dirent.h>
#include <sys/stat.h>
#include <unistd.h>

struct __aegis_names {
    char **items;
    int count;
    int cap;
};

static struct __aegis_names __aegis_before;

static void __aegis_add(struct __aegis_names *list, const char *name) {
    if (list->count >= list->cap) {
        int cap = list->cap ? list->cap * 2 : 16;
        char **items = (char **)malloc(sizeof(char *) * (size_t)cap);
        if (!items) return;
        if (list->items) {
            memcpy(items, list->items, sizeof(char *) * (size_t)list->count);
            free(list->items);
        }
        list->items = items;
        list->cap = cap;
    }
    {
        char *copy = (char *)malloc(strlen(name) + 1);
        if (!copy) return;
        strcpy(copy, name);
        list->items[list->count++] = copy;
    }
}

static void __aegis_walk(const char *base, const char *rel, struct __aegis_names *list) {
    char path[4096];
    DIR *dir;
    struct dirent *entry;
    if (rel[0] == '\0') snprintf(path, sizeof(path), "%s", base);
    else snprintf(path, sizeof(path), "%s/%s", base, rel);
    dir = opendir(path);
    if (!dir) return;
    while ((entry = readdir(dir)) != NULL) {
        char next_rel[4096];
        char full[4096];
        struct stat st;
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0) continue;
        if (rel[0] == '\0') snprintf(next_rel, sizeof(next_rel), "%s", entry->d_name);
        else snprintf(next_rel, sizeof(next_rel), "%s/%s", rel, entry->d_name);
        snprintf(full, sizeof(full), "%s/%s", base, next_rel);
        if (lstat(full, &st) != 0) continue;
        if (S_ISLNK(st.st_mode)) continue;
        if (S_ISDIR(st.st_mode)) __aegis_walk(base, next_rel, list);
        else if (S_ISREG(st.st_mode)) __aegis_add(list, next_rel);
    }
    closedir(dir);
}

static int __aegis_cmp(const void *a, const void *b) {
    return strcmp(*(const char *const *)a, *(const char *const *)b);
}

static struct __aegis_names __aegis_scan(void) {
    struct __aegis_names list;
    char base[4096];
    list.items = NULL;
    list.count = 0;
    list.cap = 0;
    if (!getcwd(base, sizeof(base))) return list;
    __aegis_walk(base, "", &list);
    if (list.count > 1) qsort(list.items, (size_t)list.count, sizeof(char *), __aegis_cmp);
    return list;
}

static void __aegis_b64(const unsigned char *data, size_t len, char *out) {
    static const char table[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    size_t i = 0;
    size_t j = 0;
    for (; i + 2 < len; i += 3) {
        unsigned int n = ((unsigned int)data[i] << 16) | ((unsigned int)data[i + 1] << 8) | (unsigned int)data[i + 2];
        out[j++] = table[(n >> 18) & 63];
        out[j++] = table[(n >> 12) & 63];
        out[j++] = table[(n >> 6) & 63];
        out[j++] = table[n & 63];
    }
    if (i < len) {
        unsigned int n = (unsigned int)data[i] << 16;
        int rem = (int)(len - i);
        if (rem > 1) n |= (unsigned int)data[i + 1] << 8;
        out[j++] = table[(n >> 18) & 63];
        out[j++] = table[(n >> 12) & 63];
        out[j++] = rem > 1 ? table[(n >> 6) & 63] : '=';
        out[j++] = '=';
    }
    out[j] = '\0';
}

static void __aegis_append(char **buf, size_t *len, size_t *cap, const char *text) {
    size_t add = strlen(text);
    if (*len + add + 1 > *cap) {
        size_t next = *cap ? *cap * 2 : 256;
        char *res;
        while (next < *len + add + 1) next *= 2;
        res = (char *)realloc(*buf, next);
        if (!res) return;
        *buf = res;
        *cap = next;
    }
    memcpy(*buf + *len, text, add);
    *len += add;
    (*buf)[*len] = '\0';
}

static unsigned char *__aegis_gzip_file(const char *path, size_t *out_len) {
    char cmd[16384];
    const char *prefix = "/usr/bin/gzip -9 -c '";
    size_t plen = strlen(prefix);
    size_t pos = 0;
    size_t i;
    FILE *pipe;
    unsigned char *data = NULL;
    size_t len = 0;
    size_t cap = 0;
    if (plen + 8 >= sizeof(cmd)) return NULL;
    memcpy(cmd, prefix, plen);
    pos = plen;
    for (i = 0; path[i] != '\0'; i++) {
        if (pos + 8 >= sizeof(cmd)) return NULL;
        if (path[i] == '\'') {
            memcpy(cmd + pos, "'\\''", 4);
            pos += 4;
        } else {
            cmd[pos++] = path[i];
        }
    }
    cmd[pos++] = '\'';
    cmd[pos] = '\0';
    pipe = popen(cmd, "r");
    if (!pipe) return NULL;
    for (;;) {
        unsigned char chunk[4096];
        size_t got = fread(chunk, 1, sizeof(chunk), pipe);
        if (got > 0) {
            if (len + got > cap) {
                size_t next = cap ? cap * 2 : 8192;
                unsigned char *res;
                while (next < len + got) next *= 2;
                res = (unsigned char *)realloc(data, next);
                if (!res) { free(data); pclose(pipe); return NULL; }
                data = res;
                cap = next;
            }
            memcpy(data + len, chunk, got);
            len += got;
            if (len > 10485760) { free(data); pclose(pipe); return NULL; }
        }
        if (got < sizeof(chunk)) break;
    }
    if (pclose(pipe) != 0 || len == 0) {
        free(data);
        return NULL;
    }
    *out_len = len;
    return data;
}

static int __aegis_tmp_seq = 0;

static unsigned char *__aegis_gzip_data(const unsigned char *data, size_t len, size_t *out_len) {
    char path[128];
    FILE *f;
    unsigned char *out;
    snprintf(path, sizeof(path), "/tmp/__aegis_%ld_%d.bin", (long)getpid(), ++__aegis_tmp_seq);
    f = fopen(path, "wb");
    if (!f) return NULL;
    if (len > 0 && fwrite(data, 1, len, f) != len) {
        fclose(f);
        remove(path);
        return NULL;
    }
    fclose(f);
    out = __aegis_gzip_file(path, out_len);
    remove(path);
    return out;
}

static unsigned char *__aegis_xor_data(const unsigned char *data, size_t len) {
    unsigned char *out = (unsigned char *)malloc(len > 0 ? len : 1);
    unsigned int prev = 0;
    size_t i;
    if (!out) return NULL;
    for (i = 0; i < len; i++) {
        unsigned int v = data[i];
        out[i] = (unsigned char)(v ^ prev);
        prev = v;
    }
    return out;
}

static unsigned char *__aegis_delta_data(const unsigned char *data, size_t len) {
    unsigned char *out = (unsigned char *)malloc(len > 0 ? len : 1);
    unsigned int prev = 0;
    size_t i;
    if (!out) return NULL;
    for (i = 0; i < len; i++) {
        unsigned int v = data[i];
        out[i] = (unsigned char)((v - prev) & 255);
        prev = v;
    }
    return out;
}

static unsigned char *__aegis_unb64(const char *text, size_t *out_len) {
    size_t len = strlen(text);
    unsigned char *out = (unsigned char *)malloc(len / 4 * 3 + 4);
    size_t pos = 0;
    int acc = 0;
    int bits = 0;
    size_t i;
    if (!out) return NULL;
    for (i = 0; i < len; i++) {
        int v;
        char c = text[i];
        if (c >= 'A' && c <= 'Z') v = c - 'A';
        else if (c >= 'a' && c <= 'z') v = c - 'a' + 26;
        else if (c >= '0' && c <= '9') v = c - '0' + 52;
        else if (c == '+') v = 62;
        else if (c == '/') v = 63;
        else continue;
        acc = (acc << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            out[pos++] = (unsigned char)((acc >> bits) & 255);
        }
    }
    *out_len = pos;
    return out;
}

static unsigned char *__aegis_unzip_file(const char *path, size_t *out_len) {
    char cmd[16384];
    const char *prefix = "/usr/bin/gzip -d -c '";
    size_t plen = strlen(prefix);
    size_t pos = 0;
    size_t i;
    FILE *pipe;
    unsigned char *data = NULL;
    size_t len = 0;
    size_t cap = 0;
    if (plen + 8 >= sizeof(cmd)) return NULL;
    memcpy(cmd, prefix, plen);
    pos = plen;
    for (i = 0; path[i] != '\0'; i++) {
        if (pos + 8 >= sizeof(cmd)) return NULL;
        if (path[i] == '\'') {
            memcpy(cmd + pos, "'\\''", 4);
            pos += 4;
        } else {
            cmd[pos++] = path[i];
        }
    }
    cmd[pos++] = '\'';
    cmd[pos] = '\0';
    pipe = popen(cmd, "r");
    if (!pipe) return NULL;
    for (;;) {
        unsigned char chunk[4096];
        size_t got = fread(chunk, 1, sizeof(chunk), pipe);
        if (got > 0) {
            if (len + got > cap) {
                size_t next = cap ? cap * 2 : 8192;
                unsigned char *res;
                while (next < len + got) next *= 2;
                res = (unsigned char *)realloc(data, next);
                if (!res) { free(data); pclose(pipe); return NULL; }
                data = res;
                cap = next;
            }
            memcpy(data + len, chunk, got);
            len += got;
            if (len > 10485760) { free(data); pclose(pipe); return NULL; }
        }
        if (got < sizeof(chunk)) break;
    }
    if (pclose(pipe) != 0) {
        free(data);
        return NULL;
    }
    *out_len = len;
    return data;
}

static unsigned char *__aegis_gunzip_data(const unsigned char *data, size_t len, size_t *out_len) {
    char path[128];
    FILE *f;
    unsigned char *out;
    snprintf(path, sizeof(path), "/tmp/__aegis_in_%ld_%d.gz", (long)getpid(), ++__aegis_tmp_seq);
    f = fopen(path, "wb");
    if (!f) return NULL;
    if (len > 0 && fwrite(data, 1, len, f) != len) {
        fclose(f);
        remove(path);
        return NULL;
    }
    fclose(f);
    out = __aegis_unzip_file(path, out_len);
    remove(path);
    return out;
}

static void __aegis_input(void) {
    size_t name_len = 0;
    size_t gz_len = 0;
    size_t data_len = 0;
    unsigned char *name_bytes;
    unsigned char *gz;
    unsigned char *data;
    char name[512];
    char base[4096];
    char path[4608];
    const char *mode = "__AEGIS_INPUT_MODE__";
    FILE *f;
    size_t i;
    name_bytes = __aegis_unb64("__AEGIS_INPUT_NAME__", &name_len);
    if (!name_bytes) return;
    if (name_len == 0 || name_len >= sizeof(name)) { free(name_bytes); return; }
    memcpy(name, name_bytes, name_len);
    name[name_len] = '\0';
    free(name_bytes);
    gz = __aegis_unb64(__AEGIS_INPUT_DATA__, &gz_len);
    if (!gz) return;
    data = __aegis_gunzip_data(gz, gz_len, &data_len);
    free(gz);
    if (!data) return;
    if (strcmp(mode, "xor") == 0) {
        int prev = 0;
        for (i = 0; i < data_len; i++) { prev ^= data[i]; data[i] = (unsigned char)prev; }
    } else if (strcmp(mode, "delta") == 0) {
        int prev = 0;
        for (i = 0; i < data_len; i++) { prev = (prev + data[i]) & 255; data[i] = (unsigned char)prev; }
    }
    if (getcwd(base, sizeof(base))) {
        snprintf(path, sizeof(path), "%s/%s", base, name);
        f = fopen(path, "wb");
        if (f) {
            if (data_len > 0) fwrite(data, 1, data_len, f);
            fclose(f);
        }
    }
    free(data);
}

static void __aegis_dump(void) {
    struct __aegis_names after = __aegis_scan();
    char *lines = NULL;
    size_t lines_len = 0;
    size_t lines_cap = 0;
    int count = 0;
    int notes = 0;
    long long total = 0;
    char base[4096];
    int i;
    if (!getcwd(base, sizeof(base))) return;
    for (i = 0; i < after.count; i++) {
        const char *rel = after.items[i];
        char full[4096];
        struct stat st;
        int seen = 0;
        long long size;
        char note[4352];
        char *name_b64;
        char *data_b64;
        int k;
        unsigned char *wire = NULL;
        size_t wire_len = 0;
        const char *prefix = "__AEGIS_FILE_";
        int ok = 1;
        for (k = 0; k < __aegis_before.count; k++) {
            if (strcmp(__aegis_before.items[k], rel) == 0) { seen = 1; break; }
        }
        if (seen) continue;
        snprintf(full, sizeof(full), "%s/%s", base, rel);
        if (stat(full, &st) != 0 || !S_ISREG(st.st_mode)) continue;
        size = (long long)st.st_size;
        if (count >= 5) {
            if (notes < 5) {
                snprintf(note, sizeof(note), "[%s was not attached: too many files]\n", rel);
                __aegis_append(&lines, &lines_len, &lines_cap, note);
                notes++;
            }
            continue;
        }
        if (size > 10485760) {
            if (notes < 5) {
                snprintf(note, sizeof(note), "[%s was not attached: files are too large]\n", rel);
                __aegis_append(&lines, &lines_len, &lines_cap, note);
                notes++;
            }
            continue;
        }
        if (total + size > 64512) {
            FILE *f = fopen(full, "rb");
            unsigned char *raw = NULL;
            unsigned char *xor_data = NULL;
            unsigned char *delta_data = NULL;
            unsigned char *cands[3] = { NULL, NULL, NULL };
            const char *kinds[3] = { "__AEGIS_GZIP_", "__AEGIS_XOR_", "__AEGIS_DELTA_" };
            size_t lens[3] = { 0, 0, 0 };
            int best = -1;
            if (f) {
                raw = (unsigned char *)malloc((size_t)(size > 0 ? size : 1));
                if (raw && fread(raw, 1, (size_t)size, f) != (size_t)size) {
                    free(raw);
                    raw = NULL;
                }
                fclose(f);
            }
            if (raw != NULL) {
                cands[0] = __aegis_gzip_data(raw, (size_t)size, &lens[0]);
                if (cands[0] != NULL && total + (long long)lens[0] <= 64512) {
                    best = 0;
                } else if (size <= 1048576) {
                    xor_data = __aegis_xor_data(raw, (size_t)size);
                    delta_data = __aegis_delta_data(raw, (size_t)size);
                    if (xor_data != NULL) cands[1] = __aegis_gzip_data(xor_data, (size_t)size, &lens[1]);
                    if (delta_data != NULL) cands[2] = __aegis_gzip_data(delta_data, (size_t)size, &lens[2]);
                    for (k = 0; k < 3; k++) {
                        if (cands[k] != NULL && (best < 0 || lens[k] < lens[best])) best = k;
                    }
                }
            }
            free(raw);
            free(xor_data);
            free(delta_data);
            if (best >= 0 && total + (long long)lens[best] <= 64512) {
                wire = cands[best];
                wire_len = lens[best];
                prefix = kinds[best];
                cands[best] = NULL;
            } else {
                ok = 0;
            }
            for (k = 0; k < 3; k++) free(cands[k]);
            if (!ok) {
                if (notes < 5) {
                    snprintf(note, sizeof(note), "[%s was not attached: files are too large]\n", rel);
                    __aegis_append(&lines, &lines_len, &lines_cap, note);
                    notes++;
                }
                continue;
            }
        } else {
            FILE *f = fopen(full, "rb");
            if (!f) continue;
            wire = (unsigned char *)malloc((size_t)(size > 0 ? size : 1));
            if (!wire) { fclose(f); continue; }
            wire_len = fread(wire, 1, (size_t)size, f);
            fclose(f);
        }
        if (ok && wire != NULL) {
            name_b64 = (char *)malloc(strlen(rel) * 2 + 8);
            data_b64 = (char *)malloc(wire_len / 3 * 4 + 8);
            if (name_b64 && data_b64) {
                __aegis_b64((const unsigned char *)rel, strlen(rel), name_b64);
                __aegis_b64(wire, wire_len, data_b64);
                total += (long long)wire_len;
                count++;
                __aegis_append(&lines, &lines_len, &lines_cap, prefix);
                __aegis_append(&lines, &lines_len, &lines_cap, "__AEGIS_TOKEN__");
                __aegis_append(&lines, &lines_len, &lines_cap, "__ ");
                __aegis_append(&lines, &lines_len, &lines_cap, name_b64);
                __aegis_append(&lines, &lines_len, &lines_cap, " ");
                __aegis_append(&lines, &lines_len, &lines_cap, data_b64);
                __aegis_append(&lines, &lines_len, &lines_cap, "\n");
            }
            free(name_b64);
            free(data_b64);
        }
        free(wire);
    }
    if (lines && lines_len > 0) {
        fputc('\n', stdout);
        fwrite(lines, 1, lines_len, stdout);
        fflush(stdout);
    }
    free(lines);
}
'''

_CC_MAIN_RE = re.compile(r"\bmain\s*\(([^)]*)\)")


def _wrap_cc(
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    match = _CC_MAIN_RE.search(code)
    if match is None:
        return code
    params = match.group(1).strip()
    call = "" if params in ("", "void") else "argc, argv"
    harness = _fill_input(
        _CC_HARNESS, input_name, _quoted(input_data), input_mode
    ).replace("__AEGIS_TOKEN__", token)
    epilogue = (
        "\nint main(int argc, char **argv) {\n"
        "    (void)argc;\n"
        "    (void)argv;\n"
        "    __aegis_input();\n"
        "    __aegis_before = __aegis_scan();\n"
        "    int __aegis_rc = __aegis_user_main(" + call + ");\n"
        "    __aegis_dump();\n"
        "    return __aegis_rc;\n"
        "}\n"
    )
    return (
        "#ifndef __cplusplus\n"
        "#define _POSIX_C_SOURCE 200809L\n"
        "#endif\n"
        "#define main __aegis_user_main\n"
        + code
        + "\n#undef main\n"
        + harness
        + epilogue
    )


_WRAPPERS = {
    "javascript": _wrap_javascript,
    "java": _wrap_java,
    "c": _wrap_cc,
    "cpp": _wrap_cc,
    "csharp": _wrap_csharp,
    "ruby": _wrap_ruby,
    "php": _wrap_php,
    "go": _wrap_go,
    "rust": _wrap_rust,
    "kotlin": _wrap_kotlin,
    "swift": _wrap_swift,
    "scala": _wrap_scala,
    "perl": _wrap_perl,
    "r": _wrap_r,
}


def wrap_source(
    language: str,
    code: str,
    token: str,
    input_name: str = "",
    input_data: str = "",
    input_mode: str = "raw",
) -> str:
    """Wrap user code so new files are printed as marker lines.

    The input_name, input_data and input_mode values describe an optional
    file to put in the working folder before user code runs. input_name and
    input_data are base64 text; input_data is gzip-compressed and may use
    the xor or delta byte filter. Returns the code unchanged when the
    language has no wrapper or when the code shape is not recognized.
    """
    wrapper = _WRAPPERS.get(language)
    if wrapper is None:
        return code
    try:
        return wrapper(code, token, input_name, input_data, input_mode)
    except Exception:
        return code

