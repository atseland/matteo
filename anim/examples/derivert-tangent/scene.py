"""Familie B (graf og grense). Mønster: graf til venstre, regning til høyre, live verdi med ValueTracker."""
from campus_anim import *


def f(x):
    return x**2 - 4 * x + 5


class DerivertTangent(CampusScene):
    def construct(self):
        self.show_title()

        # --- Graf i venstre sone -------------------------------------------------------------------------
        axes = Axes(
            x_range=[-0.5, 5, 1], y_range=[-0.5, 6, 1], x_length=6, y_length=4.6,
            axis_config={"color": MUTED, "include_numbers": True, "font_size": 24},
        )
        LEFT_ZONE.place(axes)
        graph = axes.plot(f, x_range=[0, 4.2], color=PRIMARY)  # hold grafen innenfor y-aksen
        f_lab = MathTex("f(x)=x^2-4x+5", color=PRIMARY, font_size=30)
        f_lab.move_to(axes.c2p(1.7, 5.6))
        A = Dot(axes.c2p(3, f(3)), color=TEXT)
        A_lab = MathTex("A", font_size=30).next_to(A, DR, buff=0.08)

        with self.beat("oppgave"):
            self.play(Create(axes), run_time=1)
            self.play(Create(graph), FadeIn(f_lab), run_time=1.2)
            self.play(FadeIn(A, scale=0.5), Write(A_lab))

        # --- Sekant med live Δx ----------------------------------------------------------------------------
        dx = ValueTracker(1.2)

        def b_point():
            return axes.c2p(3 + dx.get_value(), f(3 + dx.get_value()))

        B = always_redraw(lambda: Dot(b_point(), color=FOCUS))

        def secant():
            k = (f(3 + dx.get_value()) - f(3)) / dx.get_value()
            lo, hi = max(0.5, 3 + (-0.4 - 2) / k), min(4.8, 3 + (5.8 - 2) / k)
            return axes.plot(lambda x: k * (x - 3) + 2, x_range=[lo, hi], color=RESULT)

        sec = always_redraw(secant)
        legs = always_redraw(lambda: VGroup(
            DashedLine(axes.c2p(3, 2), axes.c2p(3 + dx.get_value(), 2), color=FOCUS),
            DashedLine(axes.c2p(3 + dx.get_value(), 2), b_point(), color=RESULT),
        ))
        slope_lab = MathTex(r"\frac{\Delta y}{\Delta x} =", font_size=34)
        slope_val = NbDecimal((f(4.2) - 2) / 1.2, num_decimal_places=3, font_size=34, color=RESULT)
        slope_val.add_updater(lambda m: m.set_value((f(3 + dx.get_value()) - 2) / dx.get_value()))
        dx_lab = MathTex(r"\Delta x =", font_size=34, color=FOCUS)
        dx_val = NbDecimal(1.2, num_decimal_places=3, font_size=34, color=FOCUS)
        dx_val.add_updater(lambda m: m.set_value(dx.get_value()))
        live = VGroup(VGroup(dx_lab, dx_val).arrange(RIGHT), VGroup(slope_lab, slope_val).arrange(RIGHT))
        live.arrange(DOWN, aligned_edge=LEFT, buff=0.3)
        RIGHT_ZONE.place(live, align="top_left", buff=0.3)
        slope_val.add_updater(lambda m: m.next_to(slope_lab, RIGHT))
        dx_val.add_updater(lambda m: m.next_to(dx_lab, RIGHT))

        with self.beat("sekant"):
            self.play(FadeIn(B), Create(sec), Create(legs))
            self.play(FadeIn(live))

        # --- Regning i høyre sone: TransformMatchingTex med {{ }} rundt deler som skal stå stille --------------
        # self.steg: Giac sjekker hvert steg mot forrige i samme kjede (h står for Δx i Giac).
        steps = [
            self.steg(r"{{f(3+\Delta x)}} {{=}} {{(3+\Delta x)^2}} {{-4(3+\Delta x)}} {{+5}}",
                      giac="(3+h)^2-4*(3+h)+5", kjede="f"),
            self.steg(r"{{f(3+\Delta x)}} {{=}} {{9+6\Delta x+\Delta x^2}} {{-12-4\Delta x}} {{+5}}",
                      giac="9+6*h+h^2-12-4*h+5", kjede="f"),
            self.steg(r"{{f(3+\Delta x)}} {{=}} {{\Delta x^2}} {{+2\Delta x}} {{+2}}", giac="h^2+2*h+2", kjede="f"),
        ]
        quot = [
            self.steg(r"{{\frac{f(3+\Delta x)-f(3)}{\Delta x}}} {{=}} \frac{\Delta x^2+2\Delta x}{\Delta x}",
                      giac="(h^2+2*h)/h", kjede="kvotient"),
            self.steg(r"{{\frac{f(3+\Delta x)-f(3)}{\Delta x}}} {{=}} {{\Delta x+2}}", giac="h+2", kjede="kvotient"),
        ]
        for m in steps + quot:
            m.scale(0.8)
        for m in steps:
            RIGHT_ZONE.place(m, align="left", buff=0.3)
            m.shift(UP * 0.2)
        for m in quot:
            m.next_to(steps[0], DOWN, buff=0.5).align_to(steps[0], LEFT)

        with self.beat("regning"):
            self.play(Write(steps[0]))
            self.play(TransformMatchingTex(steps[0], steps[1]))
            self.play(TransformMatchingTex(steps[1], steps[2]))
            self.play(Write(quot[0]))
            self.play(TransformMatchingTex(quot[0], quot[1]))

        # Et lukket utsagn (ingen ukjente) sjekkes alene av Giac.
        lim = self.steg(r"f'(3) = \lim_{\Delta x \to 0} (\Delta x + 2) = 2", giac="limit(h+2,h,0)=2", kjede="grense",
                        font_size=40)
        lim.next_to(quot[1], DOWN, buff=0.5).align_to(steps[0], LEFT)
        box = SurroundingRectangle(lim, color=RESULT, buff=0.15)

        with self.beat("grense"):
            self.play(dx.animate.set_value(0.001), run_time=4)
            self.play(Write(lim))
            self.play(Create(box))

        # --- Tangentlikningen -------------------------------------------------------------------------------
        t = VGroup(
            MathTex("y = 2x + b"),
            self.steg(r"2 = 2 \cdot 3 + b", giac="2=2*3+b", kjede="b"),
            self.steg("b = -4", giac="b=-4", kjede="b"),
        ).arrange(DOWN, buff=0.3)
        ans = MathTex("y = 2x - 4", font_size=48, color=RESULT)
        with self.beat("tangent"):
            target = VGroup(lim, box).copy()
            RIGHT_ZONE.place(target, align="top_left", buff=0.3)
            self.play(FadeOut(VGroup(steps[2], quot[1], live)), VGroup(lim, box).animate.move_to(target))
            t.next_to(box, DOWN, buff=0.4).align_to(box, LEFT)
            for m in t:
                self.play(Write(m), run_time=0.7)
            ans.next_to(t, DOWN, buff=0.4).align_to(box, LEFT)
            self.play(Write(ans))
            self.play(Circumscribe(ans, color=RESULT), Flash(A, color=RESULT))
