require darg
require DagorStdGuiRender
require DagorMath
require math
require app
require HeroManager
require RadarHud
require Unit
require WTCamera
require hud
require strings

struct CanvasParams
  textColor : E3DCOLOR
  backColor : E3DCOLOR
  fontId : int = -1
  fontSize : int = 16

[export]
def setup_data(props : Properties&; var storage : CanvasParams&)
  storage.textColor = props |> getColor("textColor", E3DCOLOR(0xFFFF8B81))
  storage.backColor = props |> getColor("backColor", E3DCOLOR(0xDC180808))
  storage.fontId = props |> getFontId()
  storage.fontSize = props |> getInt("fontSize", 16)

[export]
def draw(var ctx : GuiContext&; _rdata : ElemRenderData& const; _rstate : RenderState& const; data : CanvasParams&)
  let hero = get_watched_hero()
  if hero == null || hero.isDelayed || hero.army <= 0
    return

  var font : StdGuiFontContext
  get_font_context(font, data.fontId, 0, 0, data.fontSize)
  ctx |> set_font(data.fontId, 0, 0)
  ctx |> set_font_ht(data.fontSize)

  get_all_units() <| $(units : array<Unit?> const#)
    for unit in units
      if unit == null || unit.isDelayed || !unit.isFlightModelWrap || unit.army <= 0 || unit.army == hero.army
        continue

      var screenPos = float2(0.)
      if !world_to_screen(unit.pos, screenPos)
        continue

      let label = "#{unit.id}"
      let labelLength = label |> length()
      let labelBox = get_str_bbox(label, labelLength, font)
      screenPos += float2(ctx |> hdpx(10.), -(ctx |> hdpx(10.)))

      ctx |> set_color(data.backColor)
      ctx |> render_box(screenPos.x - 2., screenPos.y - labelBox.width.y - 2., screenPos.x + labelBox.width.x + 2., screenPos.y + 2.)
      ctx |> set_color(data.textColor)
      ctx |> goto_xy(screenPos.x, screenPos.y)
      ctx |> draw_str_scaled(1., label, labelLength)
