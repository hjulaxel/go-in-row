"""
Simple GUI for testing Go-in-Row game logic.
"""

import tkinter as tk
from tkinter import messagebox
import sys
from pathlib import Path

# Add app directory to path
sys.path.insert(0, str(Path(__file__).parent))

from app.game_logic.board import Board
from app.game_logic.win_checker import WinChecker
from app.game_logic.validator import MoveValidator


class GoInRowGUI:
    def __init__(self, root, board_size=13):
        self.root = root
        self.root.title("Go-in-Row Game")

        # Game state
        self.board_size = board_size
        self.board = Board(board_size)
        self.win_checker = WinChecker(board_size)
        self.current_player = 1
        self.game_over = False

        # GUI settings
        self.cell_size = 40
        self.margin = 30

        # Colors
        self.colors = {
            'board': '#DEB887',
            'grid': '#8B4513',
            'empty': '#DEB887',
            'player1': '#000000',  # Black
            'player2': '#FFFFFF',  # White
            'highlight': '#FF6B6B',
            'last_move': '#90EE90',
            'ko_point': '#FFA500'  # Orange for Ko forbidden position
        }

        self.last_move = None
        self.highlighted_cells = []

        # Create UI
        self.create_ui()

    def create_ui(self):
        # Info panel
        info_frame = tk.Frame(self.root, bg='#F0F0F0', padx=10, pady=10)
        info_frame.pack(side=tk.TOP, fill=tk.X)

        self.turn_label = tk.Label(
            info_frame,
            text="Player 1's Turn (Black)",
            font=('Arial', 14, 'bold'),
            bg='#F0F0F0'
        )
        self.turn_label.pack(side=tk.LEFT, padx=10)

        self.captures_label = tk.Label(
            info_frame,
            text="Captures - P1: 0 | P2: 0",
            font=('Arial', 12),
            bg='#F0F0F0'
        )
        self.captures_label.pack(side=tk.LEFT, padx=20)

        self.ko_label = tk.Label(
            info_frame,
            text="",
            font=('Arial', 10),
            bg='#F0F0F0',
            fg='#FF0000'
        )
        self.ko_label.pack(side=tk.LEFT, padx=10)

        reset_btn = tk.Button(
            info_frame,
            text="New Game",
            command=self.reset_game,
            font=('Arial', 10),
            bg='#4CAF50',
            fg='white',
            padx=10,
            pady=5
        )
        reset_btn.pack(side=tk.RIGHT, padx=10)

        # Canvas for the board
        canvas_width = self.board_size * self.cell_size + 2 * self.margin
        canvas_height = self.board_size * self.cell_size + 2 * self.margin

        self.canvas = tk.Canvas(
            self.root,
            width=canvas_width,
            height=canvas_height,
            bg=self.colors['board']
        )
        self.canvas.pack(padx=10, pady=10)

        # Bind click event
        self.canvas.bind('<Button-1>', self.on_click)

        # Draw initial board
        self.draw_board()

    def draw_board(self):
        self.canvas.delete('all')

        # Draw grid lines
        for i in range(self.board_size):
            # Vertical lines
            x = self.margin + i * self.cell_size
            self.canvas.create_line(
                x, self.margin,
                x, self.margin + (self.board_size - 1) * self.cell_size,
                fill=self.colors['grid'],
                width=1
            )

            # Horizontal lines
            y = self.margin + i * self.cell_size
            self.canvas.create_line(
                self.margin, y,
                self.margin + (self.board_size - 1) * self.cell_size, y,
                fill=self.colors['grid'],
                width=1
            )

        # Draw star points (for 13x13 board)
        if self.board_size == 13:
            star_points = [(3, 3), (3, 9), (6, 6), (9, 3), (9, 9)]
            for row, col in star_points:
                x = self.margin + col * self.cell_size
                y = self.margin + row * self.cell_size
                self.canvas.create_oval(
                    x - 3, y - 3, x + 3, y + 3,
                    fill=self.colors['grid']
                )

        # Draw pieces
        for row in range(self.board_size):
            for col in range(self.board_size):
                piece = self.board.get_cell(row, col)
                if piece is not None:
                    self.draw_piece(row, col, piece)

        # Highlight last move
        if self.last_move:
            row, col = self.last_move
            self.highlight_cell(row, col, self.colors['last_move'])

        # Highlight winning line
        for row, col in self.highlighted_cells:
            self.highlight_cell(row, col, self.colors['highlight'])

        # Highlight Ko forbidden point
        if self.board.ko_point:
            row, col = self.board.ko_point
            self.highlight_cell(row, col, self.colors['ko_point'])

    def draw_piece(self, row, col, player):
        x = self.margin + col * self.cell_size
        y = self.margin + row * self.cell_size
        radius = self.cell_size * 0.4

        color = self.colors[f'player{player}']
        outline = self.colors['grid']

        self.canvas.create_oval(
            x - radius, y - radius,
            x + radius, y + radius,
            fill=color,
            outline=outline,
            width=2
        )

    def highlight_cell(self, row, col, color):
        x = self.margin + col * self.cell_size
        y = self.margin + row * self.cell_size
        size = self.cell_size * 0.15

        self.canvas.create_rectangle(
            x - size, y - size,
            x + size, y + size,
            fill=color,
            outline=color
        )

    def on_click(self, event):
        if self.game_over:
            return

        # Convert click coordinates to board position
        col = round((event.x - self.margin) / self.cell_size)
        row = round((event.y - self.margin) / self.cell_size)

        # Check if click is within board bounds
        if not (0 <= row < self.board_size and 0 <= col < self.board_size):
            return

        # Validate and make move
        self.make_move(row, col)

    def make_move(self, row, col):
        # Validate position
        is_valid, error = MoveValidator.is_valid_position(self.board, row, col)
        if not is_valid:
            messagebox.showwarning("Invalid Move", error)
            return

        # Place piece and get captures
        try:
            captured = self.board.place_piece(row, col, self.current_player)
        except ValueError as e:
            messagebox.showwarning("Invalid Move", str(e))
            return

        # Check for win
        winning_line = self.win_checker.check_win(
            self.board.grid, row, col, self.current_player
        )

        if winning_line:
            # Player wins!
            self.game_over = True
            self.last_move = (row, col)
            self.highlighted_cells = winning_line
            self.draw_board()

            player_name = f"Player {self.current_player}"
            color = "Black" if self.current_player == 1 else "White"
            messagebox.showinfo(
                "Game Over",
                f"{player_name} ({color}) wins with {len(winning_line)} in a row!"
            )
            return

        # Check suicide rule (only if no win)
        if not captured and MoveValidator.would_be_suicide(
            self.board, row, col, self.current_player, captured
        ):
            # Undo the move (remove the piece)
            self.board.grid[row][col] = None
            messagebox.showwarning(
                "Invalid Move",
                "Suicide move not allowed (doesn't capture any pieces)"
            )
            return

        # Move successful
        self.last_move = (row, col)
        self.highlighted_cells = []

        # Show capture info
        if captured:
            messagebox.showinfo(
                "Capture!",
                f"Player {self.current_player} captured {len(captured)} piece(s)!"
            )

        # Switch turns
        self.current_player = 3 - self.current_player
        self.update_ui()

    def update_ui(self):
        # Update turn label
        player_name = f"Player {self.current_player}"
        color = "Black" if self.current_player == 1 else "White"
        self.turn_label.config(text=f"{player_name}'s Turn ({color})")

        # Update captures label
        p1_captures = self.board.get_captured_count(1)
        p2_captures = self.board.get_captured_count(2)
        self.captures_label.config(
            text=f"Captures - P1: {p1_captures} | P2: {p2_captures}"
        )

        # Update Ko label
        if self.board.ko_point:
            row, col = self.board.ko_point
            self.ko_label.config(text=f"⚠ Ko: ({row},{col}) forbidden")
        else:
            self.ko_label.config(text="")

        # Redraw board
        self.draw_board()

    def reset_game(self):
        self.board = Board(self.board_size)
        self.current_player = 1
        self.game_over = False
        self.last_move = None
        self.highlighted_cells = []
        self.update_ui()


def main():
    # You can change the board size here (5-25)
    board_size = 13

    root = tk.Tk()
    app = GoInRowGUI(root, board_size=board_size)
    root.mainloop()


if __name__ == '__main__':
    main()
