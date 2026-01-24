from typing import List, Optional, Tuple


class WinChecker:
    """
    Checks for winning conditions in Go-in-Row.

    A win is achieved by getting win_length (default 5) or more
    consecutive pieces in a row horizontally, vertically, or diagonally.
    """

    def __init__(self, board_size: int, win_length: int = 5):
        """
        Initialize the win checker.

        Args:
            board_size: The size of the board
            win_length: Number of consecutive pieces needed to win (default 5)
        """
        self.board_size = board_size
        self.win_length = win_length

    def check_win(
        self,
        grid: List[List[Optional[int]]],
        last_row: int,
        last_col: int,
        player: int
    ) -> Optional[List[Tuple[int, int]]]:
        """
        Check if the last move resulted in a win.

        This checks all four directions (horizontal, vertical, and both diagonals)
        from the last placed piece to see if there are win_length or more
        consecutive pieces.

        Args:
            grid: The game board grid
            last_row: Row of the last placed piece
            last_col: Column of the last placed piece
            player: Player who made the last move

        Returns:
            List of (row, col) tuples representing the winning line if found,
            None otherwise
        """
        # Four directions to check: horizontal, vertical, diagonal \, anti-diagonal /
        directions = [
            (0, 1),   # horizontal (right)
            (1, 0),   # vertical (down)
            (1, 1),   # diagonal \ (down-right)
            (1, -1),  # anti-diagonal / (down-left)
        ]

        for dr, dc in directions:
            line = self._count_line(grid, last_row, last_col, dr, dc, player)
            if len(line) >= self.win_length:
                return line

        return None

    def _count_line(
        self,
        grid: List[List[Optional[int]]],
        row: int,
        col: int,
        dr: int,
        dc: int,
        player: int
    ) -> List[Tuple[int, int]]:
        """
        Count consecutive pieces in both directions from a starting position.

        Args:
            grid: The game board grid
            row: Starting row
            col: Starting column
            dr: Row direction (-1, 0, or 1)
            dc: Column direction (-1, 0, or 1)
            player: Player to count pieces for

        Returns:
            List of (row, col) tuples for all consecutive pieces in the line
        """
        line = [(row, col)]

        # Check in positive direction
        r, c = row + dr, col + dc
        while (0 <= r < self.board_size and
               0 <= c < self.board_size and
               grid[r][c] == player):
            line.append((r, c))
            r += dr
            c += dc

        # Check in negative direction
        r, c = row - dr, col - dc
        while (0 <= r < self.board_size and
               0 <= c < self.board_size and
               grid[r][c] == player):
            line.insert(0, (r, c))  # insert at beginning to maintain order
            r -= dr
            c -= dc

        return line
