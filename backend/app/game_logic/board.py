from typing import List, Optional, Set, Tuple
from collections import deque


class Board:
    """
    Represents a game board for Go-in-Row.

    The board is a 2D grid where:
    - None represents an empty cell
    - 1 represents player 1's piece
    - 2 represents player 2's piece
    """

    def __init__(self, size: int = 13):
        """
        Initialize a new board.

        Args:
            size: The size of the board (size x size). Default is 13.
        """
        self.size = size
        self.grid: List[List[Optional[int]]] = [[None for _ in range(size)] for _ in range(size)]
        self.captured_pieces: dict[int, int] = {1: 0, 2: 0}
        self.ko_point: Optional[Tuple[int, int]] = None  # Position forbidden by Ko rule

    def get_cell(self, row: int, col: int) -> Optional[int]:
        """
        Get the value at a specific cell.

        Args:
            row: Row index (0-indexed)
            col: Column index (0-indexed)

        Returns:
            The player number (1 or 2) or None if empty
        """
        if not self.is_valid_position(row, col):
            return None
        return self.grid[row][col]

    def is_valid_position(self, row: int, col: int) -> bool:
        """
        Check if a position is within board bounds.

        Args:
            row: Row index
            col: Column index

        Returns:
            True if position is valid, False otherwise
        """
        return 0 <= row < self.size and 0 <= col < self.size

    def is_empty(self, row: int, col: int) -> bool:
        """
        Check if a cell is empty.

        Args:
            row: Row index
            col: Column index

        Returns:
            True if cell is empty, False otherwise
        """
        if not self.is_valid_position(row, col):
            return False
        return self.grid[row][col] is None

    def _get_neighbors(self, row: int, col: int) -> List[Tuple[int, int]]:
        """
        Get orthogonal neighbors (up, down, left, right) of a position.

        Args:
            row: Row index
            col: Column index

        Returns:
            List of (row, col) tuples for valid neighboring positions
        """
        neighbors = []
        directions = [(-1, 0), (1, 0), (0, -1), (0, 1)]  # up, down, left, right

        for dr, dc in directions:
            r, c = row + dr, col + dc
            if self.is_valid_position(r, c):
                neighbors.append((r, c))

        return neighbors

    def _find_group(self, row: int, col: int) -> Set[Tuple[int, int]]:
        """
        Find all connected pieces of the same player using BFS.

        Args:
            row: Starting row index
            col: Starting column index

        Returns:
            Set of (row, col) tuples representing the connected group
        """
        player = self.grid[row][col]
        if player is None:
            return set()

        group = set()
        queue = deque([(row, col)])
        visited = set()

        while queue:
            r, c = queue.popleft()

            if (r, c) in visited:
                continue

            visited.add((r, c))

            if self.grid[r][c] == player:
                group.add((r, c))

                # Add neighbors to queue
                for nr, nc in self._get_neighbors(r, c):
                    if (nr, nc) not in visited:
                        queue.append((nr, nc))

        return group

    def _count_liberties(self, group: Set[Tuple[int, int]]) -> int:
        """
        Count the liberties (empty adjacent cells) of a group.

        Args:
            group: Set of (row, col) tuples representing a connected group

        Returns:
            Number of unique empty cells adjacent to the group
        """
        liberties = set()

        for row, col in group:
            for nr, nc in self._get_neighbors(row, col):
                if self.grid[nr][nc] is None:
                    liberties.add((nr, nc))

        return len(liberties)

    def _check_captures(self, row: int, col: int, player: int) -> List[Tuple[int, int]]:
        """
        Check for and identify captured groups after placing a piece.

        This checks all opponent groups adjacent to the placed piece
        and identifies those with zero liberties.

        Args:
            row: Row where piece was placed
            col: Column where piece was placed
            player: Player who placed the piece (1 or 2)

        Returns:
            List of (row, col) tuples for all captured pieces
        """
        opponent = 3 - player  # if player=1, opponent=2; if player=2, opponent=1
        captured_positions = []
        checked_groups = set()

        # Check all neighbors
        for nr, nc in self._get_neighbors(row, col):
            # If neighbor is an opponent piece
            if self.grid[nr][nc] == opponent:
                # Find the group this neighbor belongs to
                group = self._find_group(nr, nc)
                group_id = frozenset(group)

                # Only check each unique group once
                if group_id not in checked_groups:
                    checked_groups.add(group_id)

                    # If group has no liberties, it's captured
                    if self._count_liberties(group) == 0:
                        captured_positions.extend(group)

        return captured_positions

    def _remove_pieces(self, positions: List[Tuple[int, int]]) -> None:
        """
        Remove pieces from the board and update capture counts.

        Args:
            positions: List of (row, col) tuples to remove
        """
        for row, col in positions:
            player = self.grid[row][col]
            if player is not None:
                self.grid[row][col] = None
                # The player who captured gets credit
                opponent = 3 - player
                self.captured_pieces[opponent] += 1

    def place_piece(self, row: int, col: int, player: int) -> List[Tuple[int, int]]:
        """
        Place a piece on the board and process any captures.

        Args:
            row: Row index
            col: Column index
            player: Player number (1 or 2)

        Returns:
            List of (row, col) tuples for captured pieces (empty if no captures)

        Raises:
            ValueError: If position is invalid, occupied, or violates Ko rule
        """
        if not self.is_valid_position(row, col):
            raise ValueError(f"Position ({row}, {col}) is outside board bounds")

        if not self.is_empty(row, col):
            raise ValueError(f"Position ({row}, {col}) is already occupied")

        # Check Ko rule: position cannot be the forbidden ko point
        if self.ko_point and (row, col) == self.ko_point:
            raise ValueError(f"Position ({row}, {col}) violates Ko rule (cannot immediately recapture)")

        # Place the piece
        self.grid[row][col] = player

        # Check for captures
        captured = self._check_captures(row, col, player)

        # Remove captured pieces
        if captured:
            self._remove_pieces(captured)

        # Update Ko point: if exactly one stone was captured, that position is forbidden next turn
        # This prevents immediate recapture that would recreate the board state
        if len(captured) == 1:
            # Check if this was a simple recapture situation
            # (the placed stone would also be capturable if opponent plays at the captured position)
            self.ko_point = captured[0]
        else:
            # Clear ko point for any other situation (no capture, or multiple captures)
            self.ko_point = None

        return captured

    def get_captured_count(self, player: int) -> int:
        """
        Get the number of pieces captured by a player.

        Args:
            player: Player number (1 or 2)

        Returns:
            Number of opponent pieces captured by this player
        """
        return self.captured_pieces.get(player, 0)
