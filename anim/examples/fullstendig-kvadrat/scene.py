"""Familie A (likningssteg). Mønster: én likning som omformes på samme sted med TransformMatchingTex,
figur til venstre som begrunner steget, FOCUS-farge på leddet som endres."""
from campus_anim import *

S = 0.55  # Manim-enheter per lengdeenhet i figuren; x tegnes som 4 enheter lang


class FullstendigKvadrat(CampusScene):
    def construct(self):
        self.show_title()

        # --- Algebra: alltid på samme sted, venstrejustert i høyre sone --------------------------------------
        # self.steg lager MathTex og lar Giac sjekke at steget følger av forrige steg (giac=samme steg i Giac).
        def eq(tex, giac, **kw):
            m = self.steg(tex, giac=giac, font_size=44, **kw)
            RIGHT_ZONE.place(m, align="left", buff=0.4)
            return m

        e0 = eq(r"{{x^2}} {{+6x}} {{+5}} {{=0}}", "x^2+6*x+5=0")
        with self.beat("likning"):
            self.play(Write(e0))

        # --- Arealmodell i venstre sone ----------------------------------------------------------------------
        x = 4 * S
        sq = Square(side_length=x, color=PRIMARY, fill_opacity=0.35)
        rect = Rectangle(width=6 * S, height=x, color=SECONDARY, fill_opacity=0.35).next_to(sq, RIGHT, buff=0)
        fig = VGroup(sq, rect)
        LEFT_ZONE.place(fig, buff=0.6)
        sq_lab = MathTex("x^2", font_size=36).move_to(sq)
        rect_lab = MathTex("6x", font_size=36).move_to(rect)

        r1 = Rectangle(width=3 * S, height=x, color=SECONDARY, fill_opacity=0.35)
        r2 = Rectangle(width=x, height=3 * S, color=SECONDARY, fill_opacity=0.35)
        r1.next_to(sq, RIGHT, buff=0)
        r2.next_to(sq, DOWN, buff=0)
        r1_lab = MathTex("3x", font_size=32).move_to(r1)
        r2_lab = MathTex("3x", font_size=32).move_to(r2)

        with self.beat("areal"):
            self.play(FadeIn(sq), Write(sq_lab))
            self.play(FadeIn(rect), Write(rect_lab))
            left_half, right_half = rect.copy().stretch(0.5, 0, about_edge=LEFT), rect.copy().stretch(
                0.5, 0, about_edge=RIGHT)
            self.remove(rect)
            self.add(left_half, right_half)
            self.play(
                Transform(left_half, r1), Transform(right_half, r2),
                FadeOut(rect_lab), FadeIn(r1_lab), FadeIn(r2_lab), run_time=1.5,
            )

        corner = Square(side_length=3 * S, color=FOCUS, fill_opacity=0.5).next_to(r1, DOWN, buff=0)
        corner_lab = MathTex("9", font_size=36, color=FOCUS).move_to(corner)
        e1 = eq(r"{{x^2}} {{+6x}} {{+9}} {{-9}} {{+5}} {{=0}}", "x^2+6*x+9-9+5=0")
        e1.set_color_by_tex("+9", FOCUS)
        e1.set_color_by_tex("-9", FOCUS)

        with self.beat("hjorne"):
            self.play(Create(corner), Write(corner_lab))
            self.play(TransformMatchingTex(e0, e1))

        e2 = eq(r"{{(x+3)^2}} {{-9}} {{+5}} {{=0}}", "(x+3)^2-9+5=0")
        e3 = eq(r"{{(x+3)^2}} {{-4}} {{=0}}", "(x+3)^2-4=0")
        e4 = eq(r"{{(x+3)^2}} {{=4}}", "(x+3)^2=4")
        e5 = eq(r"x+3 = 2 \quad \lor \quad x+3=-2", "x+3=2 or x+3=-2")
        big_sq = SurroundingRectangle(VGroup(sq, r1, r2, corner), color=RESULT, buff=0)
        side_lab = MathTex("x+3", font_size=36, color=RESULT).next_to(big_sq, UP, buff=0.15)

        with self.beat("kvadrat"):
            self.play(Create(big_sq), Write(side_lab))
            self.play(TransformMatchingTex(e1, e2))
            self.play(TransformMatchingTex(e2, e3))
            self.play(TransformMatchingTex(e3, e4))
            self.play(FadeOut(e4, shift=UP * 0.3), FadeIn(e5, shift=UP * 0.3))

        ans = eq(r"x = -1 \quad \lor \quad x = -5", "x=-1 or x=-5", color=RESULT)
        box = SurroundingRectangle(ans, color=RESULT, buff=0.2)
        with self.beat("svar"):
            self.play(e5.animate.shift(UP * 0.9))
            ans.next_to(e5, DOWN, buff=0.6).align_to(e5, LEFT)
            box.move_to(ans)
            self.play(Write(ans), Create(box))
