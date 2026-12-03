# SketchUp -> JSON exporter for the carbon viewer's "Import Test Model" workflow.
# Launched by ifc_viewer/serve.ps1 as:  SketchUp.exe -RubyStartup export_skp.rb
# Paths come from environment variables set by the server:
#   LC_SKP_IN   model to open      LC_SKP_OUT  JSON to write      LC_SKP_DONE  status marker
# Output (metres, Z up): one element per group/component instance with its own faces,
# plus one element for loose top-level faces.
require "json"

IN_PATH = ENV["LC_SKP_IN"]
OUT_PATH = ENV["LC_SKP_OUT"]
DONE_PATH = ENV["LC_SKP_DONE"]
INCH = 0.0254

# Unattended run: other extensions (e.g. OpenStudio's "Removing previously linked
# OpenStudio model...") can open a message box when the model loads, which would block
# this SketchUp forever. In this converter-only process, answer such boxes with the safe
# default (OK / No / Cancel) and note them. Never active in a normal SketchUp session.
$lc_suppressed = []
if IN_PATH
  module UI
    class << self
      alias_method :lc_orig_messagebox, :messagebox
      def messagebox(message = "", type = MB_OK, *rest)
        $lc_suppressed << message.to_s.strip[0, 160]
        case type
        when MB_OKCANCEL, MB_RETRYCANCEL then IDCANCEL
        when MB_YESNO, MB_YESNOCANCEL then IDNO
        when MB_ABORTRETRYIGNORE then IDIGNORE
        else IDOK
        end
      end
    end
  end
end

def lc_material_name(mat)
  return nil unless mat
  dn = mat.respond_to?(:display_name) ? mat.display_name : nil
  (dn && !dn.empty?) ? dn : mat.name
end

def lc_collect(entities, tr, inherited_mat, label, tag, out, stats)
  elem = { "name" => label, "tag" => tag, "materials" => [], "positions" => [], "indices" => [], "faces" => 0 }
  entities.each do |e|
    if e.is_a?(Sketchup::Face)
      mat = e.material || e.back_material || inherited_mat
      name = lc_material_name(mat)
      elem["materials"] << name if name
      mesh = e.mesh(0)
      mesh.transform!(tr)
      base = elem["positions"].length / 3
      mesh.points.each { |p| elem["positions"].push(p.x * INCH, p.y * INCH, p.z * INCH) }
      mesh.polygons.each do |poly|
        idx = poly.map { |i| i.abs - 1 }
        (1...(idx.length - 1)).each { |k| elem["indices"].push(base + idx[0], base + idx[k], base + idx[k + 1]) }
      end
      elem["faces"] += 1
      stats["faces"] += 1
    elsif e.is_a?(Sketchup::Group) || e.is_a?(Sketchup::ComponentInstance)
      next unless e.visible? && (e.layer.nil? || e.layer.visible?)
      name = e.name.to_s.empty? ? e.definition.name.to_s : e.name.to_s
      kind = e.is_a?(Sketchup::Group) ? "group" : "component"
      stats[kind + "s"] += 1
      child = lc_collect(e.definition.entities, tr * e.transformation, e.material || inherited_mat,
                         name, e.layer ? e.layer.name : "", out, stats)
      if child && child["faces"] > 0
        has_sub = e.definition.entities.any? { |x| x.is_a?(Sketchup::Group) || x.is_a?(Sketchup::ComponentInstance) }
        child["kind"] = kind
        child["manifold"] = e.respond_to?(:manifold?) ? e.manifold? : nil
        child["volume_m3"] = (!has_sub && e.respond_to?(:volume) && e.volume > 0) ? e.volume * INCH**3 : nil
        out << child
      end
    elsif e.is_a?(Sketchup::Edge)
      stats["edges"] += 1
    end
  end
  elem["materials"].uniq!
  elem
end

def lc_same_path?(a, b)
  a.to_s.tr("\\", "/").downcase == b.to_s.tr("\\", "/").downcase
end

def lc_export
  # The server passes the file on SketchUp's command line, so it is normally
  # already open (this also skips the Welcome screen). Fall back to open_file.
  model = Sketchup.active_model
  unless model && lc_same_path?(model.path, IN_PATH)
    ok = Sketchup.open_file(IN_PATH)
    raise "SketchUp could not open the file (it may be from a newer SketchUp version)" unless ok
    model = Sketchup.active_model
  end
  stats = { "faces" => 0, "groups" => 0, "components" => 0, "edges" => 0 }
  out = []
  loose = lc_collect(model.entities, Geom::Transformation.new, nil, "Loose geometry", "", out, stats)
  if loose["faces"] > 0
    loose["kind"] = "loose"
    loose["manifold"] = nil
    out << loose
  end
  units = model.options["UnitsOptions"]["LengthUnit"] rescue nil
  File.write(OUT_PATH, JSON.generate({
    "source" => "SketchUp #{Sketchup.version}", "model" => File.basename(IN_PATH),
    "units" => "m", "up" => "z", "displayLengthUnit" => units, "stats" => stats,
    "materials" => model.materials.map { |m| lc_material_name(m) },
    "tags" => model.layers.map(&:name), "elements" => out,
    "suppressedDialogs" => $lc_suppressed
  }))
  File.write(DONE_PATH, "ok")
rescue Exception => e
  File.write(DONE_PATH, "error: #{e.message}")
ensure
  UI.start_timer(1, false) do
    begin
      Sketchup.active_model.close(true) rescue nil
    ensure
      Sketchup.quit
    end
  end
end

# Wait (up to 90 s) until the command-line model is the active model, then export.
$lc_waited = 0
$lc_timer = UI.start_timer(1, true) do
  $lc_waited += 1
  m = Sketchup.active_model
  if (m && lc_same_path?(m.path, IN_PATH)) || $lc_waited >= 90
    UI.stop_timer($lc_timer)
    lc_export
  end
end
