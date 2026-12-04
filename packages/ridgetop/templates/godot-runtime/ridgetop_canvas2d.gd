extends Control

# Ridgetop HTML5-Compatible Canvas2D Rendering Engine for Godot 4.
# Executes compiled TypeScript 2D Canvas UI and HUD draw code directly inside
# CanvasItem._draw() with linear/radial gradients, tangent-arc rounded rects,
# nested polygon clipping, even-odd spotlight cutouts, soft drop shadows,
# dashed & thick polyline strokes, outlined display typography, and sub-region
# texture blitting.

class CanvasGradientObj extends RefCounted:
	var is_radial: bool = false
	var x0: float = 0.0
	var y0: float = 0.0
	var r0: float = 0.0
	var x1: float = 0.0
	var y1: float = 0.0
	var r1: float = 1.0
	var stops: Array[Dictionary] = []
	var _cache_key: String = ""

	func _init(radial: bool, ax0: float, ay0: float, ar0: float, ax1: float, ay1: float, ar1: float) -> void:
		is_radial = radial
		x0 = ax0
		y0 = ay0
		r0 = maxf(0.0, ar0)
		x1 = ax1
		y1 = ay1
		r1 = maxf(0.0001, ar1)

	func addColorStop(offset_val: Variant = 0.0, color_val: Variant = "#000000") -> void:
		var off := clampf(Canvas2DContext._f(offset_val, 0.0), 0.0, 1.0)
		var col := Canvas2DContext.parse_css_color_variant(color_val)
		var entry := { "offset": off, "color": col }
		var inserted := false
		for i in range(stops.size()):
			var cur: Dictionary = stops[i]
			if off < float(cur["offset"]):
				stops.insert(i, entry)
				inserted = true
				break
		if not inserted:
			stops.append(entry)
		_cache_key = ""

	func get_cache_key() -> String:
		if _cache_key != "":
			return _cache_key
		var inner_ratio := 0.0
		if is_radial and r1 > 0.0001 and r0 > 0.0:
			inner_ratio = clampf(r0 / r1, 0.0, 0.98)
		var parts := PackedStringArray()
		parts.append("R:%.3f" % inner_ratio if is_radial else "L")
		for i in range(stops.size()):
			var st: Dictionary = stops[i]
			var c: Color = st["color"] as Color
			parts.append("%.3f:%s" % [float(st["offset"]), c.to_html(true)])
		_cache_key = "|".join(parts)
		return _cache_key

	func sample_at(t: float) -> Color:
		if stops.is_empty():
			return Color(0.0, 0.0, 0.0, 0.0)
		var u := clampf(t, 0.0, 1.0)
		var first: Dictionary = stops[0]
		if u <= float(first["offset"]):
			return first["color"] as Color
		var last: Dictionary = stops[stops.size() - 1]
		if u >= float(last["offset"]):
			return last["color"] as Color
		for i in range(stops.size() - 1):
			var s0: Dictionary = stops[i]
			var s1: Dictionary = stops[i + 1]
			var o0 := float(s0["offset"])
			var o1 := float(s1["offset"])
			if u >= o0 and u <= o1:
				var span := o1 - o0
				if span <= 0.00001:
					return s1["color"] as Color
				var c0: Color = s0["color"] as Color
				var c1: Color = s1["color"] as Color
				return c0.lerp(c1, (u - o0) / span)
		return last["color"] as Color


class Canvas2DContext extends RefCounted:
	static var _color_cache: Dictionary = {}
	static var _font_parse_cache: Dictionary = {}

	var _ctrl: Control = null
	var _canvas_size: Vector2 = Vector2(1280.0, 720.0)

	# Public HTML5 CanvasRenderingContext2D properties
	var fillStyle: Variant = "#ffffff"
	var strokeStyle: Variant = "#000000"
	var lineWidth: float = 1.0
	var lineCap: String = "butt"
	var lineJoin: String = "miter"
	var miterLimit: float = 10.0
	var globalAlpha: float = 1.0
	var font: String = "700 14px sans-serif"
	var textAlign: String = "left"
	var textBaseline: String = "alphabetic"
	var letterSpacing: String = "0px"
	var shadowColor: String = "#00000000"
	var shadowBlur: float = 0.0
	var shadowOffsetX: float = 0.0
	var shadowOffsetY: float = 0.0
	var lineDashOffset: float = 0.0
	var imageSmoothingEnabled: bool = true
	var filter: String = "none"
	var globalCompositeOperation: String = "source-over"

	# Internal transform, clip, dash, and path state
	var _xform: Transform2D = Transform2D.IDENTITY
	var _has_clip: bool = false
	var _clip_is_axis_rect: bool = false
	var _clip_poly: PackedVector2Array = PackedVector2Array()
	var _clip_aabb: Rect2 = Rect2()
	var _line_dash: Array[float] = []
	var _state_stack: Array[Dictionary] = []

	var _subpaths: Array[Dictionary] = []
	var _cur_screen: Vector2 = Vector2.ZERO
	var _has_cur_pt: bool = false

	func _init(owner_ctrl: Control) -> void:
		_ctrl = owner_ctrl

	func _begin_draw(viewport_size: Vector2) -> void:
		_canvas_size = Vector2(maxf(1.0, viewport_size.x), maxf(1.0, viewport_size.y))
		fillStyle = "#ffffff"
		strokeStyle = "#000000"
		lineWidth = 1.0
		lineCap = "butt"
		lineJoin = "miter"
		miterLimit = 10.0
		globalAlpha = 1.0
		font = "700 14px sans-serif"
		textAlign = "left"
		textBaseline = "alphabetic"
		letterSpacing = "0px"
		shadowColor = "#00000000"
		shadowBlur = 0.0
		shadowOffsetX = 0.0
		shadowOffsetY = 0.0
		lineDashOffset = 0.0
		imageSmoothingEnabled = true
		filter = "none"
		globalCompositeOperation = "source-over"
		_xform = Transform2D.IDENTITY
		_has_clip = false
		_clip_is_axis_rect = false
		_clip_poly = PackedVector2Array()
		_clip_aabb = Rect2()
		_line_dash.clear()
		_state_stack.clear()
		_subpaths.clear()
		_cur_screen = Vector2.ZERO
		_has_cur_pt = false

	static func _f(v: Variant, def: float = 0.0) -> float:
		if v is float:
			var fv := v as float
			return def if (is_nan(fv) or is_inf(fv)) else fv
		if v is int:
			return float(v as int)
		if v is bool:
			return 1.0 if (v as bool) else 0.0
		if v is String:
			var sv := (v as String).strip_edges()
			if sv.is_valid_float():
				var parsed := float(sv)
				return def if (is_nan(parsed) or is_inf(parsed)) else parsed
		return def

	static func _b(v: Variant, def: bool = false) -> bool:
		if v == null:
			return def
		if v is bool:
			return v as bool
		if v is int:
			return (v as int) != 0
		if v is float:
			var fv := v as float
			return fv != 0.0 and not is_nan(fv)
		if v is String:
			return (v as String).length() > 0
		return true

	static func _s(v: Variant, def: String = "") -> String:
		if v == null:
			return def
		if v is String:
			return v as String
		return str(v)

	static func parse_css_color_variant(val: Variant) -> Color:
		if val == null:
			return Color(0.0, 0.0, 0.0, 0.0)
		if val is Color:
			return val as Color
		if val is String:
			return _parse_css_color(val as String)
		return Color(0.0, 0.0, 0.0, 0.0)

	static func _hex_nibble(code: int) -> int:
		if code >= 48 and code <= 57:
			return code - 48
		if code >= 65 and code <= 70:
			return code - 55
		if code >= 97 and code <= 102:
			return code - 87
		return -1

	static func _hex_byte(s: String, offset: int) -> int:
		var hi := _hex_nibble(s.unicode_at(offset))
		var lo := _hex_nibble(s.unicode_at(offset + 1))
		if hi < 0 or lo < 0:
			return 0
		return hi * 16 + lo

	static func _parse_css_color(raw: String) -> Color:
		if _color_cache.has(raw):
			return _color_cache[raw] as Color
		if _color_cache.size() >= 1536:
			_color_cache.clear()
		var s := raw.strip_edges()
		if s == "" or s == "transparent" or s == "none":
			var tr := Color(0.0, 0.0, 0.0, 0.0)
			_color_cache[raw] = tr
			return tr
		var res := Color(0.0, 0.0, 0.0, 0.0)
		if s.begins_with("#"):
			var hlen := s.length() - 1
			if hlen == 3:
				var r3 := _hex_nibble(s.unicode_at(1))
				var g3 := _hex_nibble(s.unicode_at(2))
				var b3 := _hex_nibble(s.unicode_at(3))
				if r3 >= 0 and g3 >= 0 and b3 >= 0:
					res = Color(float(r3) / 15.0, float(g3) / 15.0, float(b3) / 15.0, 1.0)
			elif hlen == 4:
				var r4 := _hex_nibble(s.unicode_at(1))
				var g4 := _hex_nibble(s.unicode_at(2))
				var b4 := _hex_nibble(s.unicode_at(3))
				var a4 := _hex_nibble(s.unicode_at(4))
				if r4 >= 0 and g4 >= 0 and b4 >= 0 and a4 >= 0:
					res = Color(float(r4) / 15.0, float(g4) / 15.0, float(b4) / 15.0, float(a4) / 15.0)
			elif hlen == 6:
				res = Color(
					float(_hex_byte(s, 1)) / 255.0,
					float(_hex_byte(s, 3)) / 255.0,
					float(_hex_byte(s, 5)) / 255.0,
					1.0
				)
			elif hlen >= 8:
				var alpha_idx := 7 if hlen == 8 else (s.length() - 2)
				res = Color(
					float(_hex_byte(s, 1)) / 255.0,
					float(_hex_byte(s, 3)) / 255.0,
					float(_hex_byte(s, 5)) / 255.0,
					float(_hex_byte(s, alpha_idx)) / 255.0
				)
			_color_cache[raw] = res
			return res

		var low := s.to_lower()
		if low == "white":
			res = Color.WHITE
			_color_cache[raw] = res
			return res
		if low == "black":
			res = Color.BLACK
			_color_cache[raw] = res
			return res

		if low.begins_with("rgba(") or low.begins_with("rgb("):
			var open_idx := low.find("(")
			var close_idx := low.rfind(")")
			if open_idx >= 0 and close_idx > open_idx:
				var body := low.substr(open_idx + 1, close_idx - open_idx - 1).replace("/", ",")
				var raw_parts := body.split(",", false)
				if raw_parts.size() < 3:
					raw_parts = body.split(" ", false)
				if raw_parts.size() >= 3:
					var rc := _parse_rgb_channel(raw_parts[0])
					var gc := _parse_rgb_channel(raw_parts[1])
					var bc := _parse_rgb_channel(raw_parts[2])
					var ac := 1.0
					if raw_parts.size() >= 4:
						ac = _parse_alpha_channel(raw_parts[3])
					res = Color(rc, gc, bc, ac)
					_color_cache[raw] = res
					return res

		res = Color.from_string(low, Color(0.0, 0.0, 0.0, 0.0))
		_color_cache[raw] = res
		return res

	static func _parse_rgb_channel(part: String) -> float:
		var t := part.strip_edges()
		if t.ends_with("%"):
			var pct := _f(t.substr(0, t.length() - 1), 0.0)
			return clampf(pct / 100.0, 0.0, 1.0)
		return clampf(_f(t, 0.0) / 255.0, 0.0, 1.0)

	static func _parse_alpha_channel(part: String) -> float:
		var t := part.strip_edges()
		if t.ends_with("%"):
			var pct := _f(t.substr(0, t.length() - 1), 100.0)
			return clampf(pct / 100.0, 0.0, 1.0)
		return clampf(_f(t, 1.0), 0.0, 1.0)

	# --------------------------------------------------------------------------
	# State Stack & Transforms
	# --------------------------------------------------------------------------

	func save() -> void:
		_state_stack.append({
			"fillStyle": fillStyle,
			"strokeStyle": strokeStyle,
			"lineWidth": lineWidth,
			"lineCap": lineCap,
			"lineJoin": lineJoin,
			"miterLimit": miterLimit,
			"globalAlpha": globalAlpha,
			"font": font,
			"textAlign": textAlign,
			"textBaseline": textBaseline,
			"letterSpacing": letterSpacing,
			"shadowColor": shadowColor,
			"shadowBlur": shadowBlur,
			"shadowOffsetX": shadowOffsetX,
			"shadowOffsetY": shadowOffsetY,
			"lineDashOffset": lineDashOffset,
			"imageSmoothingEnabled": imageSmoothingEnabled,
			"filter": filter,
			"globalCompositeOperation": globalCompositeOperation,
			"xform": _xform,
			"has_clip": _has_clip,
			"clip_is_axis_rect": _clip_is_axis_rect,
			"clip_poly": _clip_poly.duplicate(),
			"clip_aabb": _clip_aabb,
			"dash": _line_dash.duplicate()
		})

	func restore() -> void:
		if _state_stack.is_empty():
			return
		var st: Dictionary = _state_stack.pop_back()
		fillStyle = st["fillStyle"]
		strokeStyle = st["strokeStyle"]
		lineWidth = float(st["lineWidth"])
		lineCap = str(st["lineCap"])
		lineJoin = str(st["lineJoin"])
		miterLimit = float(st["miterLimit"])
		globalAlpha = float(st["globalAlpha"])
		font = str(st["font"])
		textAlign = str(st["textAlign"])
		textBaseline = str(st["textBaseline"])
		letterSpacing = str(st["letterSpacing"])
		shadowColor = str(st["shadowColor"])
		shadowBlur = float(st["shadowBlur"])
		shadowOffsetX = float(st["shadowOffsetX"])
		shadowOffsetY = float(st["shadowOffsetY"])
		lineDashOffset = float(st["lineDashOffset"])
		imageSmoothingEnabled = bool(st["imageSmoothingEnabled"])
		filter = str(st["filter"])
		globalCompositeOperation = str(st["globalCompositeOperation"])
		_xform = st["xform"] as Transform2D
		_has_clip = bool(st["has_clip"])
		_clip_is_axis_rect = bool(st["clip_is_axis_rect"])
		_clip_poly = st["clip_poly"] as PackedVector2Array
		_clip_aabb = st["clip_aabb"] as Rect2
		var saved_dash: Array[float] = []
		var raw_dash: Array = st["dash"] as Array
		for d in raw_dash:
			saved_dash.append(float(d))
		_line_dash = saved_dash

	func setTransform(a: Variant = 1.0, b: Variant = 0.0, c: Variant = 0.0, d: Variant = 1.0, e: Variant = 0.0, f: Variant = 0.0) -> void:
		_xform = Transform2D(
			Vector2(_f(a, 1.0), _f(b, 0.0)),
			Vector2(_f(c, 0.0), _f(d, 1.0)),
			Vector2(_f(e, 0.0), _f(f, 0.0))
		)

	func resetTransform() -> void:
		_xform = Transform2D.IDENTITY

	func translate(tx: Variant = 0.0, ty: Variant = 0.0) -> void:
		_xform = _xform * Transform2D(0.0, Vector2(_f(tx, 0.0), _f(ty, 0.0)))

	func rotate(ang: Variant = 0.0) -> void:
		_xform = _xform * Transform2D(_f(ang, 0.0), Vector2.ZERO)

	func scale(sx: Variant = 1.0, sy: Variant = 1.0) -> void:
		var fx := _f(sx, 1.0)
		var fy := _f(sy, 1.0)
		_xform = _xform * Transform2D(Vector2(fx, 0.0), Vector2(0.0, fy), Vector2.ZERO)

	# --------------------------------------------------------------------------
	# Path Construction
	# --------------------------------------------------------------------------

	func beginPath() -> void:
		_subpaths.clear()
		_has_cur_pt = false

	func _append_screen_pt(sp: Vector2) -> void:
		if _subpaths.is_empty():
			var first_pts := PackedVector2Array()
			first_pts.append(sp)
			_subpaths.append({ "pts": first_pts, "closed": false })
			_cur_screen = sp
			_has_cur_pt = true
			return
		var sub: Dictionary = _subpaths[_subpaths.size() - 1]
		if bool(sub["closed"]):
			var next_pts := PackedVector2Array()
			next_pts.append(sp)
			_subpaths.append({ "pts": next_pts, "closed": false })
			_cur_screen = sp
			_has_cur_pt = true
			return
		var pts: PackedVector2Array = sub["pts"] as PackedVector2Array
		if pts.is_empty() or pts[pts.size() - 1].distance_squared_to(sp) > 0.0004:
			pts.append(sp)
			sub["pts"] = pts
		_cur_screen = sp
		_has_cur_pt = true

	func moveTo(x: Variant = 0.0, y: Variant = 0.0) -> void:
		var sp := _xform * Vector2(_f(x, 0.0), _f(y, 0.0))
		var pts := PackedVector2Array()
		pts.append(sp)
		_subpaths.append({ "pts": pts, "closed": false })
		_cur_screen = sp
		_has_cur_pt = true

	func lineTo(x: Variant = 0.0, y: Variant = 0.0) -> void:
		var sp := _xform * Vector2(_f(x, 0.0), _f(y, 0.0))
		_append_screen_pt(sp)

	func closePath() -> void:
		if _subpaths.is_empty():
			return
		var sub: Dictionary = _subpaths[_subpaths.size() - 1]
		var pts: PackedVector2Array = sub["pts"] as PackedVector2Array
		sub["closed"] = true
		if pts.size() > 0:
			_cur_screen = pts[0]
			_has_cur_pt = true

	func rect(x: Variant = 0.0, y: Variant = 0.0, w: Variant = 0.0, h: Variant = 0.0) -> void:
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		var fw := _f(w, 0.0)
		var fh := _f(h, 0.0)
		var p0 := _xform * Vector2(fx, fy)
		var p1 := _xform * Vector2(fx + fw, fy)
		var p2 := _xform * Vector2(fx + fw, fy + fh)
		var p3 := _xform * Vector2(fx, fy + fh)
		var pts := PackedVector2Array([p0, p1, p2, p3])
		_subpaths.append({ "pts": pts, "closed": true })
		_cur_screen = p0
		_has_cur_pt = true

	func roundRect(x: Variant = 0.0, y: Variant = 0.0, w: Variant = 0.0, h: Variant = 0.0, r_val: Variant = 0.0) -> void:
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		var fw := _f(w, 0.0)
		var fh := _f(h, 0.0)
		if fw < 0.0:
			fx += fw
			fw = -fw
		if fh < 0.0:
			fy += fh
			fh = -fh
		if fw <= 0.001 or fh <= 0.001:
			rect(fx, fy, fw, fh)
			return
		var rtl := 0.0
		var rtr := 0.0
		var rbr := 0.0
		var rbl := 0.0
		if r_val is Array:
			var arr := r_val as Array
			var n := arr.size()
			if n == 1:
				rtl = maxf(0.0, _f(arr[0], 0.0))
				rtr = rtl
				rbr = rtl
				rbl = rtl
			elif n == 2:
				rtl = maxf(0.0, _f(arr[0], 0.0))
				rtr = maxf(0.0, _f(arr[1], 0.0))
				rbr = rtl
				rbl = rtr
			elif n == 3:
				rtl = maxf(0.0, _f(arr[0], 0.0))
				rtr = maxf(0.0, _f(arr[1], 0.0))
				rbr = maxf(0.0, _f(arr[2], 0.0))
				rbl = rtr
			elif n >= 4:
				rtl = maxf(0.0, _f(arr[0], 0.0))
				rtr = maxf(0.0, _f(arr[1], 0.0))
				rbr = maxf(0.0, _f(arr[2], 0.0))
				rbl = maxf(0.0, _f(arr[3], 0.0))
		else:
			rtl = maxf(0.0, _f(r_val, 0.0))
			rtr = rtl
			rbr = rtl
			rbl = rtl

		var scale_f := 1.0
		if rtl + rtr > fw and rtl + rtr > 0.0:
			scale_f = minf(scale_f, fw / (rtl + rtr))
		if rbl + rbr > fw and rbl + rbr > 0.0:
			scale_f = minf(scale_f, fw / (rbl + rbr))
		if rtl + rbl > fh and rtl + rbl > 0.0:
			scale_f = minf(scale_f, fh / (rtl + rbl))
		if rtr + rbr > fh and rtr + rbr > 0.0:
			scale_f = minf(scale_f, fh / (rtr + rbr))
		if scale_f < 1.0:
			rtl *= scale_f
			rtr *= scale_f
			rbr *= scale_f
			rbl *= scale_f

		var pts := PackedVector2Array()
		_append_corner_arc_local(pts, fx + fw - rtr, fy + rtr, rtr, -PI * 0.5, 0.0)
		_append_corner_arc_local(pts, fx + fw - rbr, fy + fh - rbr, rbr, 0.0, PI * 0.5)
		_append_corner_arc_local(pts, fx + rbl, fy + fh - rbl, rbl, PI * 0.5, PI)
		_append_corner_arc_local(pts, fx + rtl, fy + rtl, rtl, PI, PI * 1.5)
		_subpaths.append({ "pts": pts, "closed": true })
		if pts.size() > 0:
			_cur_screen = pts[0]
			_has_cur_pt = true

	func _append_corner_arc_local(pts: PackedVector2Array, cx: float, cy: float, r: float, a0: float, a1: float) -> void:
		if r <= 0.15:
			var p := _xform * Vector2(cx, cy)
			if pts.is_empty() or pts[pts.size() - 1].distance_squared_to(p) > 0.0004:
				pts.append(p)
			return
		var segs := clampi(int(ceil(sqrt(r) * 2.2)), 4, 10)
		for i in range(segs + 1):
			var t := float(i) / float(segs)
			var ang := a0 + (a1 - a0) * t
			var p := _xform * Vector2(cx + cos(ang) * r, cy + sin(ang) * r)
			if pts.is_empty() or pts[pts.size() - 1].distance_squared_to(p) > 0.0004:
				pts.append(p)

	static func _compute_arc_sweep(start_ang: float, end_ang: float, anticlockwise: bool) -> float:
		if not anticlockwise:
			if end_ang - start_ang >= TAU:
				return TAU
			if is_equal_approx(end_ang, start_ang):
				return 0.0
			var da := fposmod(end_ang - start_ang, TAU)
			return da
		else:
			if start_ang - end_ang >= TAU:
				return -TAU
			if is_equal_approx(start_ang, end_ang):
				return 0.0
			var da_ccw := fposmod(start_ang - end_ang, TAU)
			return -da_ccw

	func arc(cx: Variant = 0.0, cy: Variant = 0.0, r: Variant = 0.0, a0: Variant = 0.0, a1: Variant = 0.0, ccw: Variant = false) -> void:
		var fcx := _f(cx, 0.0)
		var fcy := _f(cy, 0.0)
		var fr := maxf(0.0, _f(r, 0.0))
		var fa0 := _f(a0, 0.0)
		var fa1 := _f(a1, 0.0)
		var is_ccw := _b(ccw, false)
		if fr <= 0.001:
			lineTo(fcx, fcy)
			return
		var sweep := _compute_arc_sweep(fa0, fa1, is_ccw)
		var scale_approx := sqrt(maxf(0.01, absf(_xform.determinant())))
		var scaled_r := fr * scale_approx
		var segs := clampi(maxi(int(ceil(absf(sweep) * 2.6)), int(ceil(absf(sweep) * sqrt(maxf(1.0, scaled_r)) * 1.35))), 6, 32)
		var is_standalone_circle := absf(sweep) >= TAU - 0.0002 and (_subpaths.is_empty() or bool((_subpaths[_subpaths.size() - 1] as Dictionary)["closed"]))
		var start_local := Vector2(fcx + cos(fa0) * fr, fcy + sin(fa0) * fr)
		if is_standalone_circle:
			var cpts := PackedVector2Array()
			for i in range(segs):
				var ang := fa0 + sweep * (float(i) / float(segs))
				cpts.append(_xform * Vector2(fcx + cos(ang) * fr, fcy + sin(ang) * fr))
			_subpaths.append({ "pts": cpts, "closed": true })
			_cur_screen = _xform * Vector2(fcx + cos(fa0 + sweep) * fr, fcy + sin(fa0 + sweep) * fr)
			_has_cur_pt = true
			return
		_append_screen_pt(_xform * start_local)
		for i in range(1, segs + 1):
			var ang2 := fa0 + sweep * (float(i) / float(segs))
			_append_screen_pt(_xform * Vector2(fcx + cos(ang2) * fr, fcy + sin(ang2) * fr))

	func ellipse(cx: Variant = 0.0, cy: Variant = 0.0, rx: Variant = 0.0, ry: Variant = 0.0, rot: Variant = 0.0, a0: Variant = 0.0, a1: Variant = 0.0, ccw: Variant = false) -> void:
		var fcx := _f(cx, 0.0)
		var fcy := _f(cy, 0.0)
		var frx := maxf(0.0, _f(rx, 0.0))
		var fry := maxf(0.0, _f(ry, 0.0))
		var frot := _f(rot, 0.0)
		var fa0 := _f(a0, 0.0)
		var fa1 := _f(a1, 0.0)
		var is_ccw := _b(ccw, false)
		if frx <= 0.001 and fry <= 0.001:
			lineTo(fcx, fcy)
			return
		var sweep := _compute_arc_sweep(fa0, fa1, is_ccw)
		var cr := cos(frot)
		var sr := sin(frot)
		var max_r := maxf(frx, fry) * sqrt(maxf(0.01, absf(_xform.determinant())))
		var segs := clampi(maxi(int(ceil(absf(sweep) * 2.6)), int(ceil(absf(sweep) * sqrt(maxf(1.0, max_r)) * 1.35))), 6, 32)
		var is_standalone := absf(sweep) >= TAU - 0.0002 and (_subpaths.is_empty() or bool((_subpaths[_subpaths.size() - 1] as Dictionary)["closed"]))
		if is_standalone:
			var epts := PackedVector2Array()
			for i in range(segs):
				var ang := fa0 + sweep * (float(i) / float(segs))
				var ex := cos(ang) * frx
				var ey := sin(ang) * fry
				epts.append(_xform * Vector2(fcx + ex * cr - ey * sr, fcy + ex * sr + ey * cr))
			_subpaths.append({ "pts": epts, "closed": true })
			var end_ex := cos(fa0 + sweep) * frx
			var end_ey := sin(fa0 + sweep) * fry
			_cur_screen = _xform * Vector2(fcx + end_ex * cr - end_ey * sr, fcy + end_ex * sr + end_ey * cr)
			_has_cur_pt = true
			return
		for i in range(segs + 1):
			var ang2 := fa0 + sweep * (float(i) / float(segs))
			var ex2 := cos(ang2) * frx
			var ey2 := sin(ang2) * fry
			_append_screen_pt(_xform * Vector2(fcx + ex2 * cr - ey2 * sr, fcy + ex2 * sr + ey2 * cr))

	func arcTo(x1: Variant = 0.0, y1: Variant = 0.0, x2: Variant = 0.0, y2: Variant = 0.0, r: Variant = 0.0) -> void:
		var fx1 := _f(x1, 0.0)
		var fy1 := _f(y1, 0.0)
		var fx2 := _f(x2, 0.0)
		var fy2 := _f(y2, 0.0)
		var rad := maxf(0.0, _f(r, 0.0))
		if not _has_cur_pt or _subpaths.is_empty():
			moveTo(fx1, fy1)
			return
		if absf(_xform.determinant()) < 0.00001:
			return
		var p0 := _xform.affine_inverse() * _cur_screen
		var p1 := Vector2(fx1, fy1)
		var p2 := Vector2(fx2, fy2)
		if rad <= 0.05 or p0.distance_squared_to(p1) < 0.00001 or p1.distance_squared_to(p2) < 0.00001:
			lineTo(fx1, fy1)
			return
		var v1 := p0 - p1
		var v2 := p2 - p1
		var u1 := v1.normalized()
		var u2 := v2.normalized()
		var cross := u1.x * u2.y - u1.y * u2.x
		if absf(cross) < 0.0001:
			lineTo(fx1, fy1)
			return
		var cos_theta := clampf(u1.dot(u2), -1.0, 1.0)
		var theta := acos(cos_theta)
		var half_theta := theta * 0.5
		var tan_half := tan(half_theta)
		var sin_half := sin(half_theta)
		if absf(tan_half) < 0.00001 or absf(sin_half) < 0.00001:
			lineTo(fx1, fy1)
			return
		var dist := rad / tan_half
		var t1 := p1 + u1 * dist
		var t2 := p1 + u2 * dist
		var bis := (u1 + u2).normalized()
		var center := p1 + bis * (rad / sin_half)
		var ang0 := atan2(t1.y - center.y, t1.x - center.x)
		var ang1 := atan2(t2.y - center.y, t2.x - center.x)
		var da := wrapf(ang1 - ang0, -PI, PI)
		var scale_approx := sqrt(maxf(0.01, absf(_xform.determinant())))
		var segs := clampi(int(ceil(absf(da) * maxf(3.2, sqrt(rad * scale_approx) * 1.5))), 4, 14)
		_append_screen_pt(_xform * t1)
		for i in range(1, segs + 1):
			var a := ang0 + da * (float(i) / float(segs))
			_append_screen_pt(_xform * Vector2(center.x + cos(a) * rad, center.y + sin(a) * rad))

	func quadraticCurveTo(cpx: Variant = 0.0, cpy: Variant = 0.0, x: Variant = 0.0, y: Variant = 0.0) -> void:
		var fcpx := _f(cpx, 0.0)
		var fcpy := _f(cpy, 0.0)
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		if not _has_cur_pt or _subpaths.is_empty():
			moveTo(fcpx, fcpy)
		var p0 := _cur_screen
		var cp := _xform * Vector2(fcpx, fcpy)
		var p1 := _xform * Vector2(fx, fy)
		var segs := 9
		for i in range(1, segs + 1):
			var t := float(i) / float(segs)
			var it := 1.0 - t
			var sp := p0 * (it * it) + cp * (2.0 * it * t) + p1 * (t * t)
			_append_screen_pt(sp)

	func bezierCurveTo(cp1x: Variant = 0.0, cp1y: Variant = 0.0, cp2x: Variant = 0.0, cp2y: Variant = 0.0, x: Variant = 0.0, y: Variant = 0.0) -> void:
		var f1x := _f(cp1x, 0.0)
		var f1y := _f(cp1y, 0.0)
		var f2x := _f(cp2x, 0.0)
		var f2y := _f(cp2y, 0.0)
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		if not _has_cur_pt or _subpaths.is_empty():
			moveTo(f1x, f1y)
		var p0 := _cur_screen
		var cp1 := _xform * Vector2(f1x, f1y)
		var cp2 := _xform * Vector2(f2x, f2y)
		var p1 := _xform * Vector2(fx, fy)
		var segs := 11
		for i in range(1, segs + 1):
			var t := float(i) / float(segs)
			var it := 1.0 - t
			var sp := p0 * (it * it * it) + cp1 * (3.0 * it * it * t) + cp2 * (3.0 * it * t * t) + p1 * (t * t * t)
			_append_screen_pt(sp)

	# --------------------------------------------------------------------------
	# Line Dash & Gradients
	# --------------------------------------------------------------------------

	func setLineDash(segments: Variant = []) -> void:
		_line_dash.clear()
		if segments is Array:
			var arr := segments as Array
			for item in arr:
				var d := _f(item, 0.0)
				if d >= 0.0:
					_line_dash.append(d)
			if (_line_dash.size() % 2) == 1:
				var copy_count := _line_dash.size()
				for j in range(copy_count):
					var dv: float = _line_dash[j]
					_line_dash.append(dv)

	func getLineDash() -> Array:
		var out: Array = []
		for d in _line_dash:
			out.append(d)
		return out

	func createLinearGradient(x0: Variant = 0.0, y0: Variant = 0.0, x1: Variant = 0.0, y1: Variant = 0.0) -> CanvasGradientObj:
		return CanvasGradientObj.new(false, _f(x0, 0.0), _f(y0, 0.0), 0.0, _f(x1, 0.0), _f(y1, 0.0), 1.0)

	func createRadialGradient(x0: Variant = 0.0, y0: Variant = 0.0, r0: Variant = 0.0, x1: Variant = 0.0, y1: Variant = 0.0, r1: Variant = 1.0) -> CanvasGradientObj:
		return CanvasGradientObj.new(true, _f(x0, 0.0), _f(y0, 0.0), _f(r0, 0.0), _f(x1, 0.0), _f(y1, 0.0), _f(r1, 1.0))

	# --------------------------------------------------------------------------
	# Geometry & Clipping Helpers
	# --------------------------------------------------------------------------

	static func _clean_polygon(pts: PackedVector2Array) -> PackedVector2Array:
		var n := pts.size()
		if n < 3:
			return PackedVector2Array()
		var out := PackedVector2Array()
		for i in range(n):
			var p: Vector2 = pts[i]
			if out.is_empty() or out[out.size() - 1].distance_squared_to(p) > 0.0025:
				out.append(p)
		while out.size() >= 3 and out[out.size() - 1].distance_squared_to(out[0]) <= 0.0025:
			out.resize(out.size() - 1)
		if out.size() < 3:
			return PackedVector2Array()
		return out

	static func _compute_aabb(pts: PackedVector2Array) -> Rect2:
		if pts.is_empty():
			return Rect2()
		var first: Vector2 = pts[0]
		var min_x := first.x
		var max_x := first.x
		var min_y := first.y
		var max_y := first.y
		for i in range(1, pts.size()):
			var p: Vector2 = pts[i]
			if p.x < min_x:
				min_x = p.x
			elif p.x > max_x:
				max_x = p.x
			if p.y < min_y:
				min_y = p.y
			elif p.y > max_y:
				max_y = p.y
		return Rect2(min_x, min_y, max_x - min_x, max_y - min_y)

	static func _is_axis_aligned_quad(pts: PackedVector2Array) -> bool:
		if pts.size() != 4:
			return false
		var p0: Vector2 = pts[0]
		var p1: Vector2 = pts[1]
		var p2: Vector2 = pts[2]
		var p3: Vector2 = pts[3]
		var horizFirst := absf(p0.y - p1.y) < 0.02 and absf(p1.x - p2.x) < 0.02 and absf(p2.y - p3.y) < 0.02 and absf(p3.x - p0.x) < 0.02
		var vertFirst := absf(p0.x - p1.x) < 0.02 and absf(p1.y - p2.y) < 0.02 and absf(p2.x - p3.x) < 0.02 and absf(p3.y - p0.y) < 0.02
		return horizFirst or vertFirst

	func clip(_rule: Variant = null) -> void:
		if _subpaths.is_empty():
			_has_clip = true
			_clip_is_axis_rect = false
			_clip_poly = PackedVector2Array()
			_clip_aabb = Rect2()
			return
		var best_poly := PackedVector2Array()
		for sub in _subpaths:
			var cleaned := _clean_polygon((sub as Dictionary)["pts"] as PackedVector2Array)
			if cleaned.size() >= 3:
				best_poly = cleaned
				break
		if best_poly.size() < 3:
			_has_clip = true
			_clip_is_axis_rect = false
			_clip_poly = PackedVector2Array()
			_clip_aabb = Rect2()
			return
		if not _has_clip:
			_has_clip = true
			_clip_poly = best_poly
			_clip_aabb = _compute_aabb(best_poly)
			_clip_is_axis_rect = _is_axis_aligned_quad(best_poly)
		else:
			if _clip_poly.size() < 3:
				return
			var inter := Geometry2D.intersect_polygons(_clip_poly, best_poly)
			var picked := PackedVector2Array()
			for cand in inter:
				if not Geometry2D.is_polygon_clockwise(cand) and cand.size() >= 3:
					picked = _clean_polygon(cand)
					if picked.size() >= 3:
						break
			if picked.is_empty() and inter.size() > 0:
				picked = _clean_polygon(inter[0])
			_clip_poly = picked
			_clip_aabb = _compute_aabb(picked)
			_clip_is_axis_rect = _is_axis_aligned_quad(picked)

	static func _subtract_hole_simple(outer: PackedVector2Array, hole: PackedVector2Array) -> Array[PackedVector2Array]:
		var result: Array[PackedVector2Array] = []
		var raw_clipped := Geometry2D.clip_polygons(outer, hole)
		var has_hole_ring := false
		for part in raw_clipped:
			if Geometry2D.is_polygon_clockwise(part):
				has_hole_ring = true
				break
		if not has_hole_ring:
			for part2 in raw_clipped:
				var cp := _clean_polygon(part2)
				if cp.size() >= 3:
					result.append(cp)
			return result

		# Hole is strictly inside outer: split outer horizontally through hole's vertical center
		# so both top and bottom halves become simple hole-free polygons with zero overlap!
		var o_aabb := _compute_aabb(outer)
		var h_aabb := _compute_aabb(hole)
		var mid_y := h_aabb.position.y + h_aabb.size.y * 0.5
		var x0 := o_aabb.position.x - 4.0
		var x1 := o_aabb.position.x + o_aabb.size.x + 4.0
		var y0 := o_aabb.position.y - 4.0
		var y1 := o_aabb.position.y + o_aabb.size.y + 4.0
		var top_box := PackedVector2Array([Vector2(x0, y0), Vector2(x1, y0), Vector2(x1, mid_y), Vector2(x0, mid_y)])
		var bot_box := PackedVector2Array([Vector2(x0, mid_y), Vector2(x1, mid_y), Vector2(x1, y1), Vector2(x0, y1)])
		for half_box in [top_box, bot_box]:
			var halves := Geometry2D.intersect_polygons(outer, half_box)
			for hpoly in halves:
				if Geometry2D.is_polygon_clockwise(hpoly):
					continue
				var cut := Geometry2D.clip_polygons(hpoly, hole)
				for piece in cut:
					if Geometry2D.is_polygon_clockwise(piece):
						continue
					var cleaned := _clean_polygon(piece)
					if cleaned.size() >= 3:
						result.append(cleaned)
		return result

	func _clip_screen_poly(poly: PackedVector2Array) -> Array[PackedVector2Array]:
		var out: Array[PackedVector2Array] = []
		if poly.size() < 3:
			return out
		if not _has_clip:
			out.append(poly)
			return out
		if _clip_poly.size() < 3 or _clip_aabb.size.x <= 0.01 or _clip_aabb.size.y <= 0.01:
			return out
		var p_aabb := _compute_aabb(poly)
		if not _clip_aabb.intersects(p_aabb):
			return out
		if _clip_is_axis_rect and _clip_aabb.encloses(p_aabb):
			out.append(poly)
			return out
		var inter := Geometry2D.intersect_polygons(poly, _clip_poly)
		for piece in inter:
			if Geometry2D.is_polygon_clockwise(piece):
				continue
			var cleaned := _clean_polygon(piece)
			if cleaned.size() >= 3:
				out.append(cleaned)
		return out

	# --------------------------------------------------------------------------
	# Fill & Stroke Pipelines
	# --------------------------------------------------------------------------

	func _draw_simple_poly_solid(poly: PackedVector2Array, col: Color) -> void:
		if poly.size() < 3 or col.a <= 0.002:
			return
		var idx := Geometry2D.triangulate_polygon(poly)
		if idx.is_empty():
			return
		_ctrl.draw_colored_polygon(poly, col)

	func _draw_simple_poly_styled(poly: PackedVector2Array, style_val: Variant, inv_xf: Transform2D) -> void:
		var alpha := clampf(globalAlpha, 0.0, 1.0)
		if poly.size() < 3 or alpha <= 0.002:
			return
		if style_val is CanvasGradientObj:
			var grad := style_val as CanvasGradientObj
			if grad.stops.is_empty():
				return
			var idx := Geometry2D.triangulate_polygon(poly)
			if idx.is_empty():
				return
			var vcount := poly.size()
			var cols := PackedColorArray()
			cols.resize(vcount)
			var mod_col := Color(1.0, 1.0, 1.0, alpha)
			for ci in range(vcount):
				cols[ci] = mod_col
			var uvs := PackedVector2Array()
			uvs.resize(vcount)
			if not grad.is_radial:
				var p0 := Vector2(grad.x0, grad.y0)
				var dir := Vector2(grad.x1 - grad.x0, grad.y1 - grad.y0)
				var len_sq := dir.length_squared()
				if len_sq < 0.00001:
					var mid_c := grad.sample_at(0.5)
					mid_c.a *= alpha
					_ctrl.draw_colored_polygon(poly, mid_c)
					return
				var tex1d: Texture2D = _ctrl.get_linear_gradient_tex(grad)
				for vi in range(vcount):
					var lp := inv_xf * poly[vi]
					var u := (lp - p0).dot(dir) / len_sq
					uvs[vi] = Vector2(u, 0.5)
				_ctrl.draw_polygon(poly, cols, uvs, tex1d)
			else:
				var r_outer := maxf(0.001, grad.r1)
				var center := Vector2(grad.x1, grad.y1)
				var inv_diam := 1.0 / (2.0 * r_outer)
				var tex2d: Texture2D = _ctrl.get_radial_gradient_tex(grad)
				for vi2 in range(vcount):
					var lp2 := inv_xf * poly[vi2]
					var rel := (lp2 - center) * inv_diam
					uvs[vi2] = Vector2(0.5 + rel.x, 0.5 + rel.y)
				_ctrl.draw_polygon(poly, cols, uvs, tex2d)
			return

		var col := parse_css_color_variant(style_val)
		col.a *= alpha
		_draw_simple_poly_solid(poly, col)

	func _emit_drop_shadow(polys: Array[PackedVector2Array]) -> void:
		var sh_col := _parse_css_color(shadowColor)
		sh_col.a *= clampf(globalAlpha, 0.0, 1.0)
		if sh_col.a <= 0.01:
			return
		var blur := maxf(0.0, shadowBlur)
		var off := Vector2(shadowOffsetX, shadowOffsetY)
		if blur <= 0.5 and absf(off.x) + absf(off.y) <= 0.5:
			return
		if blur <= 0.5:
			for base_poly in polys:
				var shifted := PackedVector2Array()
				shifted.resize(base_poly.size())
				for i in range(base_poly.size()):
					shifted[i] = base_poly[i] + off
				for clipped in _clip_screen_poly(shifted):
					_draw_simple_poly_solid(clipped, sh_col)
			return

		var clamped_blur := minf(blur, 32.0)
		var deltas: Array[float] = [clamped_blur * 0.72, clamped_blur * 0.40, clamped_blur * 0.15]
		var weights: Array[float] = [0.14, 0.22, 0.34]
		for layer in range(3):
			var delta_px: float = deltas[layer]
			var layer_col := Color(sh_col.r, sh_col.g, sh_col.b, sh_col.a * float(weights[layer]))
			if layer_col.a <= 0.003:
				continue
			for base_poly2 in polys:
				var grown_list := Geometry2D.offset_polygon(base_poly2, delta_px, Geometry2D.JOIN_ROUND)
				for grown in grown_list:
					if Geometry2D.is_polygon_clockwise(grown):
						continue
					var cleaned := _clean_polygon(grown)
					if cleaned.size() < 3:
						continue
					if absf(off.x) > 0.01 or absf(off.y) > 0.01:
						for k in range(cleaned.size()):
							cleaned[k] = cleaned[k] + off
					for clipped2 in _clip_screen_poly(cleaned):
						_draw_simple_poly_solid(clipped2, layer_col)

	func _fill_screen_polys(polys: Array[PackedVector2Array]) -> void:
		if polys.is_empty():
			return
		if absf(_xform.determinant()) < 0.00001:
			return
		_emit_drop_shadow(polys)
		var inv_xf := _xform.affine_inverse()
		for poly in polys:
			for clipped in _clip_screen_poly(poly):
				_draw_simple_poly_styled(clipped, fillStyle, inv_xf)

	func fill(rule_val: Variant = null) -> void:
		if _subpaths.is_empty() or absf(_xform.determinant()) < 0.00001:
			return
		var valid_polys: Array[PackedVector2Array] = []
		for sub in _subpaths:
			var cleaned := _clean_polygon((sub as Dictionary)["pts"] as PackedVector2Array)
			if cleaned.size() >= 3:
				valid_polys.append(cleaned)
		if valid_polys.is_empty():
			return
		var rule := _s(rule_val, "nonzero")
		if rule == "evenodd" and valid_polys.size() >= 2:
			var working: Array[PackedVector2Array] = [valid_polys[0]]
			for hi in range(1, valid_polys.size()):
				var hole: PackedVector2Array = valid_polys[hi]
				var next_working: Array[PackedVector2Array] = []
				for cur in working:
					var pieces := _subtract_hole_simple(cur, hole)
					for p in pieces:
						next_working.append(p)
				working = next_working
			_fill_screen_polys(working)
			return
		_fill_screen_polys(valid_polys)

	func fillRect(x: Variant = 0.0, y: Variant = 0.0, w: Variant = 0.0, h: Variant = 0.0) -> void:
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		var fw := _f(w, 0.0)
		var fh := _f(h, 0.0)
		if absf(fw) < 0.01 or absf(fh) < 0.01 or absf(_xform.determinant()) < 0.00001:
			return
		var quad := PackedVector2Array([
			_xform * Vector2(fx, fy),
			_xform * Vector2(fx + fw, fy),
			_xform * Vector2(fx + fw, fy + fh),
			_xform * Vector2(fx, fy + fh)
		])
		var cleaned := _clean_polygon(quad)
		if cleaned.size() >= 3:
			var arr: Array[PackedVector2Array] = [cleaned]
			_fill_screen_polys(arr)

	func clearRect(x: Variant = 0.0, y: Variant = 0.0, w: Variant = 0.0, h: Variant = 0.0) -> void:
		var fw := _f(w, 0.0)
		var fh := _f(h, 0.0)
		if fw <= 0.0 or fh <= 0.0:
			return
		# Full-viewport clear at the start of a draw pass is already handled by Godot's fresh _draw() buffer.
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		if not _has_clip and fx <= 1.0 and fy <= 1.0 and fw >= _canvas_size.x * 0.95 and fh >= _canvas_size.y * 0.95:
			return

	static func _dash_polyline(pts: PackedVector2Array, is_closed: bool, dash: Array[float], dash_offset: float) -> Array[PackedVector2Array]:
		var out: Array[PackedVector2Array] = []
		if pts.size() < 2:
			return out
		var pat_len := 0.0
		for d in dash:
			pat_len += d
		if pat_len <= 0.1:
			out.append(pts)
			return out

		var work := pts.duplicate()
		if is_closed and work[work.size() - 1].distance_squared_to(work[0]) > 0.0025:
			work.append(work[0])

		var phase := fposmod(dash_offset, pat_len)
		var d_idx := 0
		var rem_in_step: float = dash[0]
		while phase > 0.0001 and dash.size() > 0:
			var cur_step: float = dash[d_idx]
			if phase >= cur_step:
				phase -= cur_step
				d_idx = (d_idx + 1) % dash.size()
				rem_in_step = dash[d_idx]
			else:
				rem_in_step = cur_step - phase
				phase = 0.0

		var cur_seg := PackedVector2Array()
		if (d_idx % 2) == 0:
			cur_seg.append(work[0])

		for i in range(work.size() - 1):
			var a: Vector2 = work[i]
			var b: Vector2 = work[i + 1]
			var edge_len := a.distance_to(b)
			if edge_len <= 0.001:
				continue
			var dir := (b - a) / edge_len
			var cursor := 0.0
			while cursor < edge_len - 0.0001:
				var take := minf(rem_in_step, edge_len - cursor)
				cursor += take
				rem_in_step -= take
				var pt := a + dir * cursor
				if (d_idx % 2) == 0:
					if cur_seg.is_empty():
						cur_seg.append(a + dir * (cursor - take))
					cur_seg.append(pt)
				if rem_in_step <= 0.0001:
					if (d_idx % 2) == 0 and cur_seg.size() >= 2:
						out.append(cur_seg)
						cur_seg = PackedVector2Array()
					d_idx = (d_idx + 1) % dash.size()
					rem_in_step = maxf(0.05, float(dash[d_idx]))
					if (d_idx % 2) == 0 and cursor < edge_len - 0.0001:
						cur_seg.append(pt)

		if (d_idx % 2) == 0 and cur_seg.size() >= 2:
			out.append(cur_seg)
		return out

	func _stroke_polyline_list(raw_pts: PackedVector2Array, is_closed: bool) -> void:
		var det := absf(_xform.determinant())
		if det < 0.00001:
			return
		var alpha := clampf(globalAlpha, 0.0, 1.0)
		if alpha <= 0.002:
			return
		var scale_f := sqrt(det)
		var scaled_w := lineWidth * scale_f
		if scaled_w <= 0.05:
			return

		var is_grad := strokeStyle is CanvasGradientObj
		var solid_col := Color.WHITE
		if not is_grad:
			solid_col = parse_css_color_variant(strokeStyle)
			solid_col.a *= alpha
			if solid_col.a <= 0.002:
				return

		var inv_xf := _xform.affine_inverse()
		var join_mode := Geometry2D.JOIN_MITER
		if lineJoin == "round":
			join_mode = Geometry2D.JOIN_ROUND
		elif lineJoin == "bevel":
			join_mode = Geometry2D.JOIN_SQUARE

		var end_mode := Geometry2D.END_BUTT
		if lineCap == "round":
			end_mode = Geometry2D.END_ROUND
		elif lineCap == "square":
			end_mode = Geometry2D.END_SQUARE

		var has_dash := false
		var scaled_dash: Array[float] = []
		for d in _line_dash:
			var sd := d * scale_f
			scaled_dash.append(sd)
			if sd > 0.05:
				has_dash = true

		if has_dash:
			var pieces := _dash_polyline(raw_pts, is_closed, scaled_dash, lineDashOffset * scale_f)
			for piece in pieces:
				_emit_open_stroke(piece, scaled_w, join_mode, end_mode, is_grad, solid_col, inv_xf)
			return

		if is_closed:
			var cleaned := _clean_polygon(raw_pts)
			if cleaned.size() < 2:
				return
			if cleaned.size() == 2:
				_emit_open_stroke(cleaned, scaled_w, join_mode, end_mode, is_grad, solid_col, inv_xf)
				return
			# Thin solid unclipped closed stroke fast-path
			if scaled_w < 1.6 and not is_grad and (not _has_clip or (_clip_is_axis_rect and _clip_aabb.encloses(_compute_aabb(cleaned)))):
				var loop_pts := cleaned.duplicate()
				loop_pts.append(cleaned[0])
				_ctrl.draw_polyline(loop_pts, solid_col, maxf(1.0, scaled_w), true)
				return
			# Split closed contour at two opposite straight-edge midpoints with END_BUTT so every
			# vertex receives exact join geometry while avoiding interior hole contours or alpha overlap.
			var n := cleaned.size()
			var k := maxi(1, int(floor(float(n) * 0.5)))
			var p0: Vector2 = cleaned[0]
			var p1: Vector2 = cleaned[1]
			var pk: Vector2 = cleaned[k]
			var pk1: Vector2 = cleaned[(k + 1) % n]
			var m0 := (p0 + p1) * 0.5
			var mk := (pk + pk1) * 0.5
			var half_a := PackedVector2Array()
			half_a.append(m0)
			for ia in range(1, k + 1):
				half_a.append(cleaned[ia])
			half_a.append(mk)
			var half_b := PackedVector2Array()
			half_b.append(mk)
			for ib in range(k + 1, n):
				half_b.append(cleaned[ib])
			half_b.append(p0)
			half_b.append(m0)
			_emit_open_stroke(half_a, scaled_w, join_mode, Geometry2D.END_BUTT, is_grad, solid_col, inv_xf)
			_emit_open_stroke(half_b, scaled_w, join_mode, Geometry2D.END_BUTT, is_grad, solid_col, inv_xf)
			return

		_emit_open_stroke(raw_pts, scaled_w, join_mode, end_mode, is_grad, solid_col, inv_xf)

	func _emit_open_stroke(pts: PackedVector2Array, scaled_w: float, join_mode: Geometry2D.PolyJoinType, end_mode: Geometry2D.PolyEndType, is_grad: bool, solid_col: Color, inv_xf: Transform2D) -> void:
		if pts.size() < 2:
			return
		var dedup := PackedVector2Array()
		for i in range(pts.size()):
			var p: Vector2 = pts[i]
			if dedup.is_empty() or dedup[dedup.size() - 1].distance_squared_to(p) > 0.0004:
				dedup.append(p)
		if dedup.size() < 2:
			return
		if scaled_w < 1.6 and not is_grad and (not _has_clip or (_clip_is_axis_rect and _clip_aabb.encloses(_compute_aabb(dedup)))):
			_ctrl.draw_polyline(dedup, solid_col, maxf(1.0, scaled_w), true)
			return
		var half_w := maxf(0.55, scaled_w * 0.5)
		var inflated := Geometry2D.offset_polyline(dedup, half_w, join_mode, end_mode)
		for poly in inflated:
			if Geometry2D.is_polygon_clockwise(poly):
				continue
			var cleaned := _clean_polygon(poly)
			if cleaned.size() < 3:
				continue
			for clipped in _clip_screen_poly(cleaned):
				if is_grad:
					_draw_simple_poly_styled(clipped, strokeStyle, inv_xf)
				else:
					_draw_simple_poly_solid(clipped, solid_col)

	func stroke() -> void:
		if _subpaths.is_empty():
			return
		for sub in _subpaths:
			var d := sub as Dictionary
			var pts: PackedVector2Array = d["pts"] as PackedVector2Array
			var closed := bool(d["closed"])
			_stroke_polyline_list(pts, closed)

	func strokeRect(x: Variant = 0.0, y: Variant = 0.0, w: Variant = 0.0, h: Variant = 0.0) -> void:
		var fx := _f(x, 0.0)
		var fy := _f(y, 0.0)
		var fw := _f(w, 0.0)
		var fh := _f(h, 0.0)
		if absf(fw) < 0.01 or absf(fh) < 0.01:
			return
		var quad := PackedVector2Array([
			_xform * Vector2(fx, fy),
			_xform * Vector2(fx + fw, fy),
			_xform * Vector2(fx + fw, fy + fh),
			_xform * Vector2(fx, fy + fh)
		])
		_stroke_polyline_list(quad, true)

	# --------------------------------------------------------------------------
	# Typography & Measurement
	# --------------------------------------------------------------------------

	static func _parse_font_spec(font_css: String) -> Dictionary:
		if _font_parse_cache.has(font_css):
			return _font_parse_cache[font_css] as Dictionary
		if _font_parse_cache.size() >= 512:
			_font_parse_cache.clear()
		var weight := 400
		var px_size := 14.0
		var head := font_css
		var px_idx := font_css.find("px")
		if px_idx > 0:
			head = font_css.substr(0, px_idx + 2)
		var tokens := head.split(" ", false)
		for tok in tokens:
			var clean := tok.strip_edges()
			if clean.ends_with("px"):
				var num_str := clean.substr(0, clean.length() - 2)
				px_size = clampf(_f(num_str, 14.0), 6.0, 160.0)
			elif clean == "bold" or clean == "bolder":
				weight = 700
			elif clean == "normal":
				weight = 400
			elif clean.is_valid_int():
				var w_val := int(clean)
				if w_val >= 100 and w_val <= 950:
					weight = w_val
		var parsed := { "weight": weight, "size": px_size }
		_font_parse_cache[font_css] = parsed
		return parsed

	func _resolve_font_and_size() -> Dictionary:
		var spec := _parse_font_spec(font)
		var weight := int(spec["weight"])
		var px := float(spec["size"])
		var fsize := maxi(6, int(round(px)))
		var spacing_px := 0
		if letterSpacing != "" and letterSpacing != "0px" and letterSpacing != "0":
			var raw_sp := letterSpacing.replace("px", "").strip_edges()
			spacing_px = clampi(int(round(_f(raw_sp, 0.0))), -4, 24)
		var fnt: Font = _ctrl.get_ui_font(weight >= 650, spacing_px)
		return { "font": fnt, "size": fsize, "px": px }

	func measureText(txt_val: Variant = "") -> Dictionary:
		var txt := _s(txt_val, "")
		if txt == "":
			return { "width": 0.0, "actualBoundingBoxAscent": 0.0, "actualBoundingBoxDescent": 0.0 }
		var info := _resolve_font_and_size()
		var fnt: Font = info["font"] as Font
		var fsize := int(info["size"])
		var px := float(info["px"])
		var scale_ratio := px / float(fsize)
		var sz := fnt.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize)
		return {
			"width": sz.x * scale_ratio,
			"actualBoundingBoxAscent": fnt.get_ascent(fsize) * scale_ratio * 0.8,
			"actualBoundingBoxDescent": fnt.get_descent(fsize) * scale_ratio * 0.8
		}

	func _draw_text_internal(txt_val: Variant, x_val: Variant, y_val: Variant, max_w_val: Variant, is_stroke: bool) -> void:
		var txt := _s(txt_val, "")
		if txt == "" or absf(_xform.determinant()) < 0.00001:
			return
		var alpha := clampf(globalAlpha, 0.0, 1.0)
		if alpha <= 0.002:
			return
		var fx := _f(x_val, 0.0)
		var fy := _f(y_val, 0.0)
		var info := _resolve_font_and_size()
		var fnt: Font = info["font"] as Font
		var fsize := int(info["size"])

		if _has_clip:
			if _clip_poly.size() < 3 or _clip_aabb.size.x <= 0.01 or _clip_aabb.size.y <= 0.01:
				return
			var screen_anchor := _xform * Vector2(fx, fy)
			var margin := float(fsize) * sqrt(absf(_xform.determinant())) + 4.0
			var expanded := _clip_aabb.grow(margin)
			if not expanded.has_point(screen_anchor):
				return

		var col := Color.WHITE
		if is_stroke:
			if strokeStyle is CanvasGradientObj:
				col = (strokeStyle as CanvasGradientObj).sample_at(0.5)
			else:
				col = parse_css_color_variant(strokeStyle)
		else:
			if fillStyle is CanvasGradientObj:
				col = (fillStyle as CanvasGradientObj).sample_at(0.42)
			else:
				col = parse_css_color_variant(fillStyle)
		col.a *= alpha
		if col.a <= 0.002:
			return

		var raw_w := fnt.get_string_size(txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize).x
		var compress_x := 1.0
		if max_w_val != null:
			var mw := _f(max_w_val, -1.0)
			if mw > 0.0 and raw_w > mw and raw_w > 0.01:
				compress_x = clampf(mw / raw_w, 0.25, 1.0)

		var eff_w := raw_w * compress_x
		var draw_x := fx
		if textAlign == "center":
			draw_x = fx - eff_w * 0.5
		elif textAlign == "right" or textAlign == "end":
			draw_x = fx - eff_w

		var ascent := fnt.get_ascent(fsize)
		var descent := fnt.get_descent(fsize)
		var baseline_y := fy
		if textBaseline == "middle":
			baseline_y = fy + (ascent - descent) * 0.5
		elif textBaseline == "top":
			baseline_y = fy + ascent * 0.88
		elif textBaseline == "hanging":
			baseline_y = fy + ascent * 0.80
		elif textBaseline == "bottom" or textBaseline == "ideographic":
			baseline_y = fy - descent * 0.85

		var text_xf := _xform
		var local_pos := Vector2(draw_x, baseline_y)
		if compress_x < 0.999:
			text_xf = _xform * Transform2D(0.0, Vector2(draw_x, baseline_y)) * Transform2D(Vector2(compress_x, 0.0), Vector2(0.0, 1.0), Vector2.ZERO)
			local_pos = Vector2.ZERO

		_ctrl.draw_set_transform_matrix(text_xf)
		if is_stroke:
			var out_sz := maxi(2, int(round(lineWidth * 1.15)))
			_ctrl.draw_string_outline(fnt, local_pos, txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize, out_sz, col)
		else:
			_ctrl.draw_string(fnt, local_pos, txt, HORIZONTAL_ALIGNMENT_LEFT, -1, fsize, col)
		_ctrl.draw_set_transform_matrix(Transform2D.IDENTITY)

	func fillText(txt_val: Variant = "", x: Variant = 0.0, y: Variant = 0.0, max_w: Variant = null) -> void:
		_draw_text_internal(txt_val, x, y, max_w, false)

	func strokeText(txt_val: Variant = "", x: Variant = 0.0, y: Variant = 0.0, max_w: Variant = null) -> void:
		_draw_text_internal(txt_val, x, y, max_w, true)

	# --------------------------------------------------------------------------
	# Image & Texture Blitting
	# --------------------------------------------------------------------------

	func drawImage(img_val: Variant = null, a1: Variant = 0.0, a2: Variant = 0.0, a3: Variant = null, a4: Variant = null, a5: Variant = null, a6: Variant = null, a7: Variant = null, a8: Variant = null) -> void:
		if img_val == null or absf(_xform.determinant()) < 0.00001:
			return
		var alpha := clampf(globalAlpha, 0.0, 1.0)
		if alpha <= 0.002:
			return
		var tex: Texture2D = null
		if img_val is Texture2D:
			tex = img_val as Texture2D
		elif img_val is Dictionary:
			var d := img_val as Dictionary
			if d.has("__rt_image"):
				tex = _ctrl.resolve_image_texture(_s(d["__rt_image"], ""))
		if tex == null:
			return

		var tw := maxf(1.0, float(tex.get_width()))
		var th := maxf(1.0, float(tex.get_height()))
		var sx := 0.0
		var sy := 0.0
		var sw := tw
		var sh := th
		var dx := 0.0
		var dy := 0.0
		var dw := tw
		var dh := th

		if a5 != null and a6 != null and a7 != null and a8 != null:
			sx = _f(a1, 0.0)
			sy = _f(a2, 0.0)
			sw = _f(a3, tw)
			sh = _f(a4, th)
			dx = _f(a5, 0.0)
			dy = _f(a6, 0.0)
			dw = _f(a7, sw)
			dh = _f(a8, sh)
		elif a3 != null and a4 != null:
			dx = _f(a1, 0.0)
			dy = _f(a2, 0.0)
			dw = _f(a3, tw)
			dh = _f(a4, th)
		else:
			dx = _f(a1, 0.0)
			dy = _f(a2, 0.0)

		if absf(dw) < 0.01 or absf(dh) < 0.01 or absf(sw) < 0.01 or absf(sh) < 0.01:
			return

		var quad := PackedVector2Array([
			_xform * Vector2(dx, dy),
			_xform * Vector2(dx + dw, dy),
			_xform * Vector2(dx + dw, dy + dh),
			_xform * Vector2(dx, dy + dh)
		])
		var cleaned := _clean_polygon(quad)
		if cleaned.size() < 3:
			return

		var inv_xf := _xform.affine_inverse()
		var mod_col := Color(1.0, 1.0, 1.0, alpha)
		for clipped in _clip_screen_poly(cleaned):
			var idx := Geometry2D.triangulate_polygon(clipped)
			if idx.is_empty():
				continue
			var vc := clipped.size()
			var cols := PackedColorArray()
			cols.resize(vc)
			var uvs := PackedVector2Array()
			uvs.resize(vc)
			for i in range(vc):
				cols[i] = mod_col
				var lp := inv_xf * clipped[i]
				var u := (sx + ((lp.x - dx) / dw) * sw) / tw
				var v := (sy + ((lp.y - dy) / dh) * sh) / th
				uvs[i] = Vector2(clampf(u, 0.0, 1.0), clampf(v, 0.0, 1.0))
			_ctrl.draw_polygon(clipped, cols, uvs, tex)


# ==============================================================================
# RidgetopCanvas2DControl Host (Control Node)
# ==============================================================================

var runtime: Node = null
var ctx: Canvas2DContext = null
var _draw_cb: Variant = null

var _fonts_loaded: bool = false
var _font_bold: Font = null
var _font_regular: Font = null
var _font_symbols: Font = null
var _font_var_cache: Dictionary = {}

var _grad1d_cache: Dictionary = {}
var _grad2d_cache: Dictionary = {}
var _local_tex_cache: Dictionary = {}

func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	texture_repeat = CanvasItem.TEXTURE_REPEAT_DISABLED
	_ensure_fonts()

func _exit_tree() -> void:
	_draw_cb = null
	if ctx != null:
		ctx.fillStyle = "#ffffff"
		ctx.strokeStyle = "#000000"
		ctx._state_stack.clear()
		ctx._ctrl = null
		ctx = null
	_grad1d_cache.clear()
	_grad2d_cache.clear()
	_local_tex_cache.clear()
	_font_var_cache.clear()
	_font_bold = null
	_font_regular = null
	_font_symbols = null
	runtime = null

func setup(rt_node: Node = null) -> void:
	runtime = rt_node
	if is_inside_tree():
		set_anchors_preset(Control.PRESET_FULL_RECT)
	texture_repeat = CanvasItem.TEXTURE_REPEAT_DISABLED
	_fonts_loaded = false
	_font_var_cache.clear()
	_ensure_fonts()

func _load_ttf_or_null(res_path: String) -> FontFile:
	if not FileAccess.file_exists(res_path):
		return null
	var ff := FontFile.new()
	ff.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
	ff.hinting = TextServer.HINTING_LIGHT
	ff.subpixel_positioning = TextServer.SUBPIXEL_POSITIONING_AUTO
	if ff.load_dynamic_font(res_path) == OK:
		return ff
	var bytes := FileAccess.get_file_as_bytes(res_path)
	if bytes.size() > 0:
		ff.data = bytes
		return ff
	return null

func _ensure_fonts() -> void:
	if _fonts_loaded:
		return
	_fonts_loaded = true
	var fallback: Font = ThemeDB.fallback_font
	var sym := _load_ttf_or_null("res://assets/fonts/ui_symbols.ttf")
	var bold := _load_ttf_or_null("res://assets/fonts/ui_bold.ttf")
	var reg := _load_ttf_or_null("res://assets/fonts/ui_regular.ttf")

	_font_symbols = sym if sym != null else fallback
	var fb_list: Array[Font] = []
	if sym != null:
		fb_list.append(sym)
	if fallback != null and fallback != sym:
		fb_list.append(fallback)

	if bold != null:
		bold.fallbacks = fb_list
		var bv := FontVariation.new()
		bv.base_font = bold
		bv.spacing_space = 1
		_font_bold = bv
	else:
		_font_bold = fallback

	if reg != null:
		reg.fallbacks = fb_list.duplicate()
		var rv := FontVariation.new()
		rv.base_font = reg
		rv.spacing_space = 1
		_font_regular = rv
	else:
		_font_regular = _font_bold if _font_bold != null else fallback

func get_ui_font(is_bold: bool, spacing_px: int = 0) -> Font:
	_ensure_fonts()
	var base: Font = _font_bold if is_bold else _font_regular
	if base == null:
		base = ThemeDB.fallback_font
	if spacing_px == 0 or base == null:
		return base
	var key := "%s:%d" % ["B" if is_bold else "R", spacing_px]
	if _font_var_cache.has(key):
		return _font_var_cache[key] as Font
	if _font_var_cache.size() >= 64:
		_font_var_cache.clear()
	var fv := FontVariation.new()
	fv.base_font = base
	fv.spacing_glyph = spacing_px
	fv.spacing_space = 1
	_font_var_cache[key] = fv
	return fv

func get_linear_gradient_tex(grad: CanvasGradientObj) -> Texture2D:
	var key := grad.get_cache_key()
	if _grad1d_cache.has(key):
		return _grad1d_cache[key] as Texture2D
	if _grad1d_cache.size() >= 512:
		_grad1d_cache.clear()
	var g := Gradient.new()
	var n := grad.stops.size()
	var offs := PackedFloat32Array()
	var cols := PackedColorArray()
	offs.resize(n)
	cols.resize(n)
	for i in range(n):
		var st: Dictionary = grad.stops[i]
		offs[i] = float(st["offset"])
		cols[i] = st["color"] as Color
	g.offsets = offs
	g.colors = cols
	var tex := GradientTexture1D.new()
	tex.width = 64
	tex.gradient = g
	_grad1d_cache[key] = tex
	return tex

func get_radial_gradient_tex(grad: CanvasGradientObj) -> Texture2D:
	var key := grad.get_cache_key()
	if _grad2d_cache.has(key):
		return _grad2d_cache[key] as Texture2D
	if _grad2d_cache.size() >= 256:
		_grad2d_cache.clear()
	var g := Gradient.new()
	var inner_ratio := 0.0
	if grad.r1 > 0.0001 and grad.r0 > 0.0:
		inner_ratio = clampf(grad.r0 / grad.r1, 0.0, 0.98)
	var offs := PackedFloat32Array()
	var cols := PackedColorArray()
	if inner_ratio > 0.001 and grad.stops.size() > 0:
		var first_st: Dictionary = grad.stops[0]
		offs.append(0.0)
		cols.append(first_st["color"] as Color)
	for i in range(grad.stops.size()):
		var st: Dictionary = grad.stops[i]
		var mapped := inner_ratio + float(st["offset"]) * (1.0 - inner_ratio)
		offs.append(mapped)
		cols.append(st["color"] as Color)
	g.offsets = offs
	g.colors = cols
	var tex := GradientTexture2D.new()
	tex.width = 64
	tex.height = 64
	tex.fill = GradientTexture2D.FILL_RADIAL
	tex.fill_from = Vector2(0.5, 0.5)
	tex.fill_to = Vector2(1.0, 0.5)
	tex.gradient = g
	_grad2d_cache[key] = tex
	return tex

func _sanitize_tex_name(raw_name: String) -> String:
	var out := ""
	var prev_dash := false
	for i in range(raw_name.length()):
		var code := raw_name.unicode_at(i)
		var ok := (code >= 48 and code <= 57) or (code >= 65 and code <= 90) or (code >= 97 and code <= 122) or code == 45 or code == 95
		if ok:
			out += raw_name.substr(i, 1)
			prev_dash = false
		elif not prev_dash:
			out += "-"
			prev_dash = true
	return out

func _try_load_single_texture(tex_id: String) -> Texture2D:
	if tex_id == "":
		return null
	if runtime != null and runtime.has_method("load_texture"):
		var rt_tex: Variant = runtime.call("load_texture", tex_id)
		if rt_tex is Texture2D:
			return rt_tex as Texture2D
	var safe := _sanitize_tex_name(tex_id)
	if _local_tex_cache.has(safe):
		var cached: Variant = _local_tex_cache[safe]
		return cached as Texture2D if cached is Texture2D else null
	var path := "res://assets/textures/%s.png" % safe
	if FileAccess.file_exists(path):
		var bytes := FileAccess.get_file_as_bytes(path)
		if bytes.size() > 0:
			var img := Image.new()
			if img.load_png_from_buffer(bytes) == OK:
				var itex := ImageTexture.create_from_image(img)
				_local_tex_cache[safe] = itex
				return itex
	if ResourceLoader.exists(path):
		var loaded: Variant = load(path)
		if loaded is Texture2D:
			_local_tex_cache[safe] = loaded
			return loaded as Texture2D
	_local_tex_cache[safe] = false
	return null

func resolve_image_texture(tex_id: String) -> Texture2D:
	var direct := _try_load_single_texture(tex_id)
	if direct != null:
		return direct
	# Graceful fallback for star-tier portrait variants (e.g. portrait_id_s2 -> portrait_id)
	var star_idx := tex_id.rfind("_s")
	if tex_id.begins_with("portrait_") and star_idx > 9:
		var suffix := tex_id.substr(star_idx + 2)
		if suffix.is_valid_int():
			return _try_load_single_texture(tex_id.substr(0, star_idx))
	return null

func get_context() -> Canvas2DContext:
	_ensure_fonts()
	if ctx == null:
		ctx = Canvas2DContext.new(self)
	return ctx

func set_draw_callback(cb: Variant) -> void:
	_draw_cb = cb
	queue_redraw()

func request_redraw() -> void:
	queue_redraw()

func _draw() -> void:
	if not (_draw_cb is Callable):
		return
	var context := get_context()
	var draw_size := size
	if draw_size.x <= 1.0 or draw_size.y <= 1.0:
		draw_size = get_viewport_rect().size
	context._begin_draw(draw_size)
	(_draw_cb as Callable).call(context)
	draw_set_transform_matrix(Transform2D.IDENTITY)
