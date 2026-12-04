extends Control

# Custom Ridgetop Canvas UI renderer for Godot 4 (zero default Godot widgets).
# Draws low-poly chamfered faceted panels, cards, pills, wrapped text, bars, lines/rings,
# accent buttons, and toggles directly inside CanvasItem._draw(), with 2D spatial gamepad focus
# and full support for both Godot Rect2/Color types and TS-compiled Array/Dictionary/Hex specs.

signal action_triggered(id: String)
signal back_pressed()
signal pointer_event(kind: String, x: float, y: float, dx: float, dy: float, button: int)

var items: Array = []
var theme_cfg: Dictionary = {
	"surface": Color("#16282ceb"),
	"surfaceAlt": Color("#213a3ff2"),
	"top": Color("#35575c88"),
	"border": Color("#63867f99"),
	"accent": Color("#efac62"),
	"accentText": Color("#162326"),
	"danger": Color("#e04f5f"),
	"success": Color("#4ad696"),
	"text": Color("#f3f6e4"),
	"muted": Color("#bcd2c8"),
	"glow": Color("#83f0d6"),
	"scrim": Color("#0b161bc4")
}

var hovered_id: String = ""
var focused_id: String = ""
var pressed_id: String = ""
var show_focus_ring: bool = true
var _dragging_stage: bool = false
var _drag_start: Vector2 = Vector2.ZERO
var _drag_moved: bool = false
var _font: Font

func _ready() -> void:
	set_anchors_preset(Control.PRESET_FULL_RECT)
	mouse_filter = Control.MOUSE_FILTER_PASS
	_font = ThemeDB.fallback_font

func _to_col(val: Variant, fallback: Color) -> Color:
	if val == null:
		return fallback
	if val is Color:
		return val as Color
	if val is String:
		var s := (val as String).strip_edges()
		if s != "":
			return Color(s)
		return fallback
	if val is Array:
		var a := val as Array
		if a.size() >= 4:
			return Color(float(a[0]), float(a[1]), float(a[2]), float(a[3]))
		if a.size() >= 3:
			return Color(float(a[0]), float(a[1]), float(a[2]), 1.0)
	return fallback

func _to_rect(val: Variant) -> Rect2:
	if val is Rect2:
		return val as Rect2
	if val is Array:
		var a := val as Array
		if a.size() >= 4:
			return Rect2(float(a[0]), float(a[1]), float(a[2]), float(a[3]))
	if val is Dictionary:
		var d := val as Dictionary
		var rx := float(d.get("x", 0.0))
		var ry := float(d.get("y", 0.0))
		var rw := float(d.get("w", d.get("width", 0.0)))
		var rh := float(d.get("h", d.get("height", 0.0)))
		return Rect2(rx, ry, rw, rh)
	return Rect2()

func apply_theme(cfg: Dictionary) -> void:
	for key in cfg.keys():
		theme_cfg[key] = _to_col(cfg[key], theme_cfg.get(key, Color.WHITE) as Color)
	queue_redraw()

func set_items(next_items: Array) -> void:
	items = next_items
	var focusables := _focusable_items()
	if focusables.is_empty():
		focused_id = ""
	elif not _has_focusable(focused_id):
		var preferred := ""
		for f in focusables:
			var fd: Dictionary = f as Dictionary
			if bool(fd.get("defaultFocus", false)):
				preferred = str(fd.get("id", ""))
				break
		focused_id = preferred if preferred != "" else str((focusables[0] as Dictionary).get("id", ""))
	if hovered_id != "" and not _has_focusable(hovered_id):
		hovered_id = ""
		mouse_default_cursor_shape = Control.CURSOR_ARROW
	if pressed_id != "" and not _has_focusable(pressed_id):
		pressed_id = ""
	queue_redraw()

func set_focus_id(id: String) -> void:
	if _has_focusable(id):
		focused_id = id
		show_focus_ring = true
		queue_redraw()

func _focusable_items() -> Array:
	var out: Array = []
	for item in items:
		if not (item is Dictionary):
			continue
		var d := item as Dictionary
		var t := str(d.get("type", ""))
		if (t == "button" or t == "toggle") and not bool(d.get("disabled", false)):
			out.append(d)
	return out

func _has_focusable(id: String) -> bool:
	if id == "":
		return false
	for item in _focusable_items():
		if str((item as Dictionary).get("id", "")) == id:
			return true
	return false

func _hit_test(pos: Vector2) -> Dictionary:
	for i in range(items.size() - 1, -1, -1):
		if not (items[i] is Dictionary):
			continue
		var item: Dictionary = items[i] as Dictionary
		var t := str(item.get("type", ""))
		if (t == "button" or t == "toggle") and not bool(item.get("disabled", false)):
			var r := _to_rect(item.get("rect", null))
			if r.has_point(pos):
				return item
	return {}

func _blocks_stage_pointer(pos: Vector2) -> bool:
	for i in range(items.size() - 1, -1, -1):
		if not (items[i] is Dictionary):
			continue
		var item: Dictionary = items[i] as Dictionary
		var t := str(item.get("type", ""))
		if t == "scrim" or ((t == "panel" or t == "card") and bool(item.get("blocksPointer", true))):
			if _to_rect(item.get("rect", null)).has_point(pos):
				return true
	return false

func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		var hit := _hit_test(mm.position)
		var next_hover := str(hit.get("id", ""))
		if next_hover != hovered_id:
			hovered_id = next_hover
			mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND if hovered_id != "" else Control.CURSOR_ARROW
			queue_redraw()
		if _dragging_stage:
			if mm.position.distance_to(_drag_start) > 6.0:
				_drag_moved = true
			if _drag_moved:
				pointer_event.emit("drag", mm.position.x, mm.position.y, mm.relative.x, mm.relative.y, 1)
				accept_event()
		else:
			pointer_event.emit("hover", mm.position.x, mm.position.y, mm.relative.x, mm.relative.y, 0)
	elif event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			if not _blocks_stage_pointer(mb.position):
				pointer_event.emit("wheel", mb.position.x, mb.position.y, 0.0, 1.0, MOUSE_BUTTON_WHEEL_UP)
				accept_event()
			return
		if mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			if not _blocks_stage_pointer(mb.position):
				pointer_event.emit("wheel", mb.position.x, mb.position.y, 0.0, -1.0, MOUSE_BUTTON_WHEEL_DOWN)
				accept_event()
			return
		if mb.button_index == MOUSE_BUTTON_RIGHT and mb.pressed:
			pointer_event.emit("context", mb.position.x, mb.position.y, 0.0, 0.0, MOUSE_BUTTON_RIGHT)
			accept_event()
			return
		if mb.button_index == MOUSE_BUTTON_LEFT:
			var hit := _hit_test(mb.position)
			if mb.pressed:
				if not hit.is_empty():
					pressed_id = str(hit.get("id", ""))
					focused_id = pressed_id
					_dragging_stage = false
					accept_event()
					queue_redraw()
				elif not _blocks_stage_pointer(mb.position):
					_dragging_stage = true
					_drag_start = mb.position
					_drag_moved = false
					accept_event()
			else:
				if pressed_id != "":
					var target := pressed_id
					pressed_id = ""
					if not hit.is_empty() and str(hit.get("id", "")) == target:
						action_triggered.emit(target)
					accept_event()
					queue_redraw()
				elif _dragging_stage:
					var was_drag := _drag_moved
					_dragging_stage = false
					_drag_moved = false
					if not was_drag:
						pointer_event.emit("tap", mb.position.x, mb.position.y, 0.0, 0.0, MOUSE_BUTTON_LEFT)
					else:
						pointer_event.emit("drag_end", mb.position.x, mb.position.y, 0.0, 0.0, MOUSE_BUTTON_LEFT)
					accept_event()

func handle_menu_input(event: InputEvent) -> bool:
	var focusables := _focusable_items()
	if event.is_action_pressed("action_cancel"):
		back_pressed.emit()
		return true
	if focusables.is_empty():
		return false
	if event.is_action_pressed("move_down"):
		show_focus_ring = true
		_move_focus_2d(Vector2(0.0, 1.0))
		return true
	if event.is_action_pressed("move_up"):
		show_focus_ring = true
		_move_focus_2d(Vector2(0.0, -1.0))
		return true
	if event.is_action_pressed("move_right"):
		show_focus_ring = true
		_move_focus_2d(Vector2(1.0, 0.0))
		return true
	if event.is_action_pressed("move_left"):
		show_focus_ring = true
		_move_focus_2d(Vector2(-1.0, 0.0))
		return true
	if event.is_action_pressed("action_confirm"):
		var id := focused_id if _has_focusable(focused_id) else str((focusables[0] as Dictionary).get("id", ""))
		if id != "":
			action_triggered.emit(id)
			return true
	return false

func _move_focus_2d(dir: Vector2) -> void:
	var focusables := _focusable_items()
	if focusables.is_empty():
		return
	var cur_idx := -1
	for i in range(focusables.size()):
		if str((focusables[i] as Dictionary).get("id", "")) == focused_id:
			cur_idx = i
			break
	if cur_idx < 0:
		focused_id = str((focusables[0] as Dictionary).get("id", ""))
		queue_redraw()
		return

	var cur_rect := _to_rect((focusables[cur_idx] as Dictionary).get("rect", null))
	var cur_center := cur_rect.position + cur_rect.size * 0.5
	var best_idx := -1
	var best_score := INF

	for i in range(focusables.size()):
		if i == cur_idx:
			continue
		var cand_rect := _to_rect((focusables[i] as Dictionary).get("rect", null))
		var cand_center := cand_rect.position + cand_rect.size * 0.5
		var delta := cand_center - cur_center
		var along := delta.dot(dir)
		if along <= 4.0:
			continue
		var perp := absf(delta.x * dir.y - delta.y * dir.x)
		var score := along + perp * 2.35
		if score < best_score:
			best_score = score
			best_idx = i

	if best_idx < 0:
		var step := 1 if (dir.x > 0.0 or dir.y > 0.0) else -1
		best_idx = (cur_idx + step + focusables.size()) % focusables.size()

	focused_id = str((focusables[best_idx] as Dictionary).get("id", ""))
	queue_redraw()

func _chamfer_points(rect: Rect2, bevel: float) -> PackedVector2Array:
	var b := minf(bevel, minf(rect.size.x / 3.0, rect.size.y / 3.0))
	var x := rect.position.x
	var y := rect.position.y
	var w := rect.size.x
	var h := rect.size.y
	return PackedVector2Array([
		Vector2(x + b, y), Vector2(x + w - b, y),
		Vector2(x + w, y + b), Vector2(x + w, y + h - b),
		Vector2(x + w - b, y + h), Vector2(x + b, y + h),
		Vector2(x, y + h - b), Vector2(x, y + b)
	])

func _draw_faceted(rect: Rect2, fill: Color, stroke: Color, highlight: Color, bevel: float = 7.0, stroke_w: float = 1.5, drop_shadow: bool = false) -> void:
	if rect.size.x <= 1.0 or rect.size.y <= 1.0:
		return
	if drop_shadow:
		var sh_rect := Rect2(rect.position + Vector2(0.0, 3.0), rect.size)
		draw_colored_polygon(_chamfer_points(sh_rect, bevel), Color(0.0, 0.0, 0.0, 0.34 * fill.a))
	var pts := _chamfer_points(rect, bevel)
	draw_colored_polygon(pts, fill)
	if highlight.a > 0.01 and rect.size.y >= 16.0:
		var b := minf(bevel, rect.size.x / 3.0)
		var top_h := maxf(2.0, minf(8.0, rect.size.y * 0.16))
		draw_rect(Rect2(rect.position.x + b * 0.7, rect.position.y + 1.0, maxf(1.0, rect.size.x - b * 1.4), top_h), highlight)
	if stroke.a > 0.01 and stroke_w > 0.0:
		var outline := pts.duplicate()
		outline.append(pts[0])
		draw_polyline(outline, stroke, stroke_w, true)

func _draw_shadowed_text(pos: Vector2, txt: String, ha: HorizontalAlignment, width: float, fsize: int, col: Color, shadow: bool) -> void:
	if txt == "" or width <= 0.0:
		return
	if shadow:
		draw_string(_font, pos + Vector2(1.0, 1.5), txt, ha, width, fsize, Color(0.0, 0.0, 0.0, 0.72 * col.a))
	draw_string(_font, pos, txt, ha, width, fsize, col)

func _draw() -> void:
	var surface: Color = theme_cfg["surface"]
	var surface_alt: Color = theme_cfg["surfaceAlt"]
	var top_hi: Color = theme_cfg["top"]
	var border: Color = theme_cfg["border"]
	var accent: Color = theme_cfg["accent"]
	var accent_text: Color = theme_cfg["accentText"]
	var danger_col: Color = theme_cfg["danger"]
	var text_col: Color = theme_cfg["text"]
	var muted_col: Color = theme_cfg["muted"]
	var scrim_col: Color = theme_cfg["scrim"]

	for raw_item in items:
		if not (raw_item is Dictionary):
			continue
		var item: Dictionary = raw_item as Dictionary
		var t := str(item.get("type", ""))
		var rect := _to_rect(item.get("rect", null))
		if t == "scrim":
			draw_rect(rect, _to_col(item.get("fill", null), scrim_col))
		elif t == "panel" or t == "card":
			var pfill := _to_col(item.get("fill", null), surface)
			var pstroke := _to_col(item.get("stroke", null), border)
			var pbevel := float(item.get("bevel", 7.0))
			var pshadow := bool(item.get("shadow", t == "card"))
			_draw_faceted(rect, pfill, pstroke, top_hi, pbevel, float(item.get("strokeWidth", 1.5)), pshadow)
			if item.has("stripe"):
				var stripe_c := _to_col(item["stripe"], accent)
				draw_rect(Rect2(rect.position.x + pbevel, rect.position.y + 1.5, maxf(2.0, rect.size.x - pbevel * 2.0), 3.0), stripe_c)
		elif t == "bar":
			var ratio := clampf(float(item.get("ratio", 0.0)), 0.0, 1.0)
			var bg_col := _to_col(item.get("bg", null), Color("#111827cc"))
			var fill_col := _to_col(item.get("fill", null), theme_cfg["glow"] as Color)
			draw_rect(rect, bg_col)
			if ratio > 0.0:
				draw_rect(Rect2(rect.position, Vector2(rect.size.x * ratio, rect.size.y)), fill_col)
			if item.has("shieldRatio"):
				var sr := clampf(float(item["shieldRatio"]), 0.0, 1.0)
				if sr > 0.0:
					draw_rect(Rect2(rect.position, Vector2(rect.size.x * sr, maxf(2.0, rect.size.y * 0.45))), Color(0.55, 0.92, 1.0, 0.9))
			if item.has("stroke"):
				draw_rect(rect, _to_col(item["stroke"], border), false, 1.0)
		elif t == "pill" or t == "badge":
			var bfill := _to_col(item.get("fill", null), surface_alt)
			var bstroke := _to_col(item.get("stroke", null), border)
			var btext := str(item.get("text", item.get("label", "")))
			var bcol := _to_col(item.get("color", null), text_col)
			var bfsize := int(item.get("size", 12))
			_draw_faceted(rect, bfill, bstroke, Color(1, 1, 1, 0.08), minf(5.0, rect.size.y * 0.35), 1.2, false)
			var by := rect.position.y + rect.size.y * 0.5 + float(bfsize) * 0.34
			_draw_shadowed_text(Vector2(rect.position.x + 4.0, by), btext, HORIZONTAL_ALIGNMENT_CENTER, maxf(1.0, rect.size.x - 8.0), bfsize, bcol, false)
		elif t == "line":
			var p1_raw = item.get("from", [0.0, 0.0])
			var p2_raw = item.get("to", [0.0, 0.0])
			if p1_raw is Array and p2_raw is Array and (p1_raw as Array).size() >= 2 and (p2_raw as Array).size() >= 2:
				var a1 := p1_raw as Array
				var a2 := p2_raw as Array
				var lcol := _to_col(item.get("color", null), accent)
				var lw := float(item.get("width", 2.0))
				draw_line(Vector2(float(a1[0]), float(a1[1])), Vector2(float(a2[0]), float(a2[1])), lcol, lw, true)
		elif t == "ring" or t == "dot":
			var cx := rect.position.x + rect.size.x * 0.5
			var cy := rect.position.y + rect.size.y * 0.5
			if item.has("center") and item["center"] is Array and (item["center"] as Array).size() >= 2:
				var ca := item["center"] as Array
				cx = float(ca[0])
				cy = float(ca[1])
			var rad := float(item.get("radius", minf(rect.size.x, rect.size.y) * 0.5))
			var rcol := _to_col(item.get("color", null), accent)
			if t == "dot":
				draw_circle(Vector2(cx, cy), maxf(1.5, rad), rcol)
			else:
				draw_arc(Vector2(cx, cy), maxf(2.0, rad), 0.0, TAU, 28, rcol, float(item.get("width", 2.0)), true)
		elif t == "text":
			var txt := str(item.get("text", ""))
			var fsize := int(item.get("size", 15))
			var col := _to_col(item.get("color", null), text_col)
			var align := str(item.get("align", "left"))
			var ha := HORIZONTAL_ALIGNMENT_CENTER if align == "center" else (HORIZONTAL_ALIGNMENT_RIGHT if align == "right" else HORIZONTAL_ALIGNMENT_LEFT)
			var use_shadow := bool(item.get("shadow", false))
			if bool(item.get("wrap", false)):
				var max_lines := int(item.get("maxLines", -1))
				if use_shadow:
					draw_multiline_string(_font, Vector2(rect.position.x + 1.0, rect.position.y + float(fsize) + 1.5), txt, ha, maxf(1.0, rect.size.x), fsize, max_lines, Color(0.0, 0.0, 0.0, 0.68 * col.a))
				draw_multiline_string(_font, Vector2(rect.position.x, rect.position.y + float(fsize)), txt, ha, maxf(1.0, rect.size.x), fsize, max_lines, col)
			else:
				var baseline_y := rect.position.y + rect.size.y * 0.5 + float(fsize) * 0.34
				_draw_shadowed_text(Vector2(rect.position.x, baseline_y), txt, ha, rect.size.x, fsize, col, use_shadow)
		elif t == "button" or t == "toggle":
			var id := str(item.get("id", ""))
			var disabled := bool(item.get("disabled", false))
			var is_hover := (not disabled) and hovered_id == id
			var is_focus := (not disabled) and show_focus_ring and focused_id == id
			var is_press := (not disabled) and pressed_id == id
			var variant := str(item.get("variant", ""))
			var primary := (variant == "primary") or bool(item.get("primary", false))
			var is_danger := variant == "danger"
			var is_selected := bool(item.get("selected", false)) or (t == "toggle" and bool(item.get("checked", false)))
			var base_fill := _to_col(item.get("fill", null), surface)
			var fill := Color("#161d20aa") if disabled else (
				accent if primary else (
				danger_col.darkened(0.28) if is_danger else (
				surface_alt.lightened(0.10) if is_selected else (
				top_hi if is_press else (
				surface_alt if (is_hover or is_focus) else base_fill)))))
			var stroke := Color("#404d5055") if disabled else (
				accent if (is_focus or is_hover or is_selected) else (
				danger_col if is_danger else _to_col(item.get("stroke", null), border)))
			var hi := Color(1, 1, 1, 0.22) if primary else top_hi
			var draw_rect_box := Rect2(rect.position + Vector2(0.0, 1.5 if is_press else 0.0), rect.size)
			_draw_faceted(draw_rect_box, fill, stroke, hi, float(item.get("bevel", 7.0)), 2.4 if is_focus else 1.5, true)
			if is_focus and not primary:
				var outer := Rect2(draw_rect_box.position - Vector2(2.0, 2.0), draw_rect_box.size + Vector2(4.0, 4.0))
				var fpts := _chamfer_points(outer, float(item.get("bevel", 7.0)) + 1.5)
				fpts.append(fpts[0])
				draw_polyline(fpts, Color(accent.r, accent.g, accent.b, 0.55), 1.5, true)
			if item.has("stripe"):
				var sc := _to_col(item["stripe"], accent)
				draw_rect(Rect2(draw_rect_box.position.x + 3.0, draw_rect_box.position.y + 5.0, 3.5, maxf(4.0, draw_rect_box.size.y - 10.0)), sc)
			var label := str(item.get("label", ""))
			if t == "toggle":
				label = "%s: %s" % [label, "ON" if bool(item.get("checked", false)) else "OFF"]
			var subtitle := str(item.get("subtitle", ""))
			var badge := str(item.get("badge", ""))
			var bw := (maxf(30.0, float(badge.length()) * 7.2 + 10.0)) if badge != "" else 0.0
			var badge_reserve := (bw + 12.0) if badge != "" else 0.0
			var label_col := accent_text if primary else (muted_col if disabled else _to_col(item.get("color", null), text_col))
			var sub_col := accent_text.lerp(Color.BLACK, 0.15) if primary else muted_col
			var pad_l := 14.0 if not item.has("stripe") else 18.0
			var pad_r := 10.0 + badge_reserve
			if subtitle != "":
				var lfsize := int(item.get("size", 14))
				var sfsize := int(item.get("subSize", 11))
				draw_string(_font, Vector2(draw_rect_box.position.x + pad_l, draw_rect_box.position.y + draw_rect_box.size.y * 0.42), label, HORIZONTAL_ALIGNMENT_LEFT, maxf(1.0, draw_rect_box.size.x - pad_l - pad_r), lfsize, label_col)
				draw_string(_font, Vector2(draw_rect_box.position.x + pad_l, draw_rect_box.position.y + draw_rect_box.size.y * 0.78), subtitle, HORIZONTAL_ALIGNMENT_LEFT, maxf(1.0, draw_rect_box.size.x - pad_l - pad_r), sfsize, sub_col)
			else:
				var fsize := int(item.get("size", 15))
				var align_b := str(item.get("align", "center"))
				var bha := HORIZONTAL_ALIGNMENT_LEFT if align_b == "left" else HORIZONTAL_ALIGNMENT_CENTER
				var tx := draw_rect_box.position.x + (pad_l if bha == HORIZONTAL_ALIGNMENT_LEFT else 6.0)
				var tw := maxf(1.0, draw_rect_box.size.x - (pad_l + pad_r if bha == HORIZONTAL_ALIGNMENT_LEFT else 12.0 + badge_reserve))
				draw_string(_font, Vector2(tx, draw_rect_box.position.y + draw_rect_box.size.y * 0.5 + float(fsize) * 0.34), label, bha, tw, fsize, label_col)
			if badge != "":
				var bh := minf(22.0, draw_rect_box.size.y - 8.0)
				var brect := Rect2(draw_rect_box.position.x + draw_rect_box.size.x - bw - 8.0, draw_rect_box.position.y + (draw_rect_box.size.y - bh) * 0.5, bw, bh)
				var bbg := Color(0, 0, 0, 0.26) if primary else Color(0, 0, 0, 0.35)
				_draw_faceted(brect, bbg, Color(1, 1, 1, 0.18), Color(0, 0, 0, 0), 4.0, 1.0, false)
				draw_string(_font, Vector2(brect.position.x + 2.0, brect.position.y + bh * 0.5 + 4.0), badge, HORIZONTAL_ALIGNMENT_CENTER, bw - 4.0, 11, label_col)
