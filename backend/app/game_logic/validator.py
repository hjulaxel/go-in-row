from typing import List, Optional, Tuple, TYPE_CHECKING

if TYPE_CHECKING:
    from .board import Board


class MoveValidator:
    """
    Validates moves and game rules for Go-in-Row.
    """

    @staticmethod
    def is_valid_position(board: "Board", row: int, col: int) -> Tuple[bool, Optional[str]]:
        """
        Check if a move to a specific position is valid.

        Args:
            board: The game board
            row: Row index
            col: Column index

        Returns:
            Tuple of (is_valid, error_message).
            If valid, returns (True, None).
            If invalid, returns (False, error_message).
        """
        # Check if position is within bounds
        if not board.is_valid_position(row, col):
            return False, f"Position ({row}, {col}) is outside board bounds (0-{board.size-1})"

        # Check if cell is empty
        if not board.is_empty(row, col):
            return False, f"Position ({row}, {col}) is already occupied"

        # Check Ko rule
        if board.ko_point and (row, col) == board.ko_point:
            return False, f"Position ({row}, {col}) violates Ko rule (cannot immediately recapture)"

        return True, None

    @staticmethod
    def validate_board_size(size: int) -> Tuple[bool, Optional[str]]:
        """
        Validate that a board size is within acceptable limits.

        Args:
            size: The proposed board size

        Returns:
            Tuple of (is_valid, error_message).
            If valid, returns (True, None).
            If invalid, returns (False, error_message).
        """
        if size < 5:
            return False, "Board size must be at least 5x5"

        if size > 25:
            return False, "Board size cannot exceed 25x25"

        return True, None

    @staticmethod
    def would_be_suicide(
        board: "Board",
        row: int,
        col: int,
        player: int,
        captured_positions: List[Tuple[int, int]]
    ) -> bool:
        """
        Check if placing a piece at a position would result in suicide
        (the group would have no liberties).

        This should be called AFTER simulating the placement and captures.

        Args:
            board: The game board (with piece already placed)
            row: Row where piece was placed
            col: Column where piece was placed
            player: Player who placed the piece
            captured_positions: List of positions that were captured

        Returns:
            True if the move would be suicide (own group has 0 liberties),
            False otherwise
        """
        # If we captured opponent pieces, it's not suicide
        # (even if our group has no liberties after placement)
        if captured_positions:
            return False

        # Find the group containing the placed piece
        group = board._find_group(row, col)

        # Count liberties of this group
        liberties = board._count_liberties(group)

        # If the group has no liberties, it's suicide
        return liberties == 0
