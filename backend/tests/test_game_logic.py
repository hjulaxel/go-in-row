import pytest
import sys
from pathlib import Path

# Add parent directory to path to import app modules
sys.path.insert(0, str(Path(__file__).parent.parent))

from app.game_logic.board import Board
from app.game_logic.win_checker import WinChecker
from app.game_logic.validator import MoveValidator


class TestBoard:
    """Tests for Board class basic functionality."""

    def test_board_initialization_default(self):
        """Test that board initializes with default size 13x13."""
        board = Board()
        assert board.size == 13
        assert len(board.grid) == 13
        assert len(board.grid[0]) == 13
        assert all(cell is None for row in board.grid for cell in row)

    def test_board_initialization_custom_size(self):
        """Test board initialization with custom sizes."""
        for size in [5, 9, 13, 19, 25]:
            board = Board(size)
            assert board.size == size
            assert len(board.grid) == size
            assert len(board.grid[0]) == size

    def test_place_piece_basic(self):
        """Test basic piece placement."""
        board = Board(9)
        captured = board.place_piece(4, 4, 1)
        assert board.grid[4][4] == 1
        assert captured == []

    def test_place_piece_returns_empty_on_no_capture(self):
        """Test that place_piece returns empty list when no capture occurs."""
        board = Board()
        result = board.place_piece(6, 6, 1)
        assert result == []

    def test_get_cell(self):
        """Test getting cell values."""
        board = Board(9)
        board.place_piece(3, 3, 1)
        board.place_piece(3, 4, 2)

        assert board.get_cell(3, 3) == 1
        assert board.get_cell(3, 4) == 2
        assert board.get_cell(0, 0) is None

    def test_is_valid_position(self):
        """Test position validation."""
        board = Board(9)
        assert board.is_valid_position(0, 0) is True
        assert board.is_valid_position(8, 8) is True
        assert board.is_valid_position(4, 4) is True
        assert board.is_valid_position(-1, 0) is False
        assert board.is_valid_position(0, -1) is False
        assert board.is_valid_position(9, 0) is False
        assert board.is_valid_position(0, 9) is False

    def test_is_empty(self):
        """Test empty cell checking."""
        board = Board(9)
        assert board.is_empty(4, 4) is True

        board.place_piece(4, 4, 1)
        assert board.is_empty(4, 4) is False

    def test_get_neighbors_center(self):
        """Test getting neighbors for center position."""
        board = Board(9)
        neighbors = board._get_neighbors(4, 4)
        assert len(neighbors) == 4
        assert (3, 4) in neighbors  # up
        assert (5, 4) in neighbors  # down
        assert (4, 3) in neighbors  # left
        assert (4, 5) in neighbors  # right

    def test_get_neighbors_corner(self):
        """Test getting neighbors for corner position."""
        board = Board(9)
        neighbors = board._get_neighbors(0, 0)
        assert len(neighbors) == 2
        assert (1, 0) in neighbors  # down
        assert (0, 1) in neighbors  # right

    def test_get_neighbors_edge(self):
        """Test getting neighbors for edge position."""
        board = Board(9)
        neighbors = board._get_neighbors(0, 4)
        assert len(neighbors) == 3
        assert (1, 4) in neighbors  # down
        assert (0, 3) in neighbors  # left
        assert (0, 5) in neighbors  # right

    def test_place_piece_out_of_bounds(self):
        """Test that placing piece out of bounds raises error."""
        board = Board(9)
        with pytest.raises(ValueError, match="outside board bounds"):
            board.place_piece(9, 9, 1)

    def test_place_piece_occupied(self):
        """Test that placing piece on occupied cell raises error."""
        board = Board(9)
        board.place_piece(4, 4, 1)
        with pytest.raises(ValueError, match="already occupied"):
            board.place_piece(4, 4, 2)


class TestGroupDetection:
    """Tests for group detection functionality."""

    def test_find_group_single_piece(self):
        """Test finding a group with a single piece."""
        board = Board(9)
        board.place_piece(4, 4, 1)

        group = board._find_group(4, 4)
        assert len(group) == 1
        assert (4, 4) in group

    def test_find_group_horizontal_line(self):
        """Test finding a horizontal group."""
        board = Board(9)
        # Place three pieces in a row for player 1
        board.place_piece(4, 3, 1)
        board.place_piece(4, 4, 1)
        board.place_piece(4, 5, 1)

        group = board._find_group(4, 4)
        assert len(group) == 3
        assert (4, 3) in group
        assert (4, 4) in group
        assert (4, 5) in group

    def test_find_group_vertical_line(self):
        """Test finding a vertical group."""
        board = Board(9)
        board.place_piece(3, 4, 2)
        board.place_piece(4, 4, 2)
        board.place_piece(5, 4, 2)

        group = board._find_group(4, 4)
        assert len(group) == 3

    def test_find_group_l_shape(self):
        """Test finding an L-shaped group."""
        board = Board(9)
        # Create an L shape
        board.place_piece(3, 3, 1)
        board.place_piece(4, 3, 1)
        board.place_piece(5, 3, 1)
        board.place_piece(5, 4, 1)

        group = board._find_group(4, 3)
        assert len(group) == 4

    def test_find_group_scattered(self):
        """Test that scattered pieces are not grouped together."""
        board = Board(9)
        board.place_piece(2, 2, 1)
        board.place_piece(6, 6, 1)  # Not connected

        group = board._find_group(2, 2)
        assert len(group) == 1
        assert (2, 2) in group
        assert (6, 6) not in group

    def test_find_group_surrounded(self):
        """Test finding a group in the middle of the board."""
        board = Board(9)
        # Create a 2x2 square
        board.place_piece(4, 4, 2)
        board.place_piece(4, 5, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(5, 5, 2)

        group = board._find_group(4, 4)
        assert len(group) == 4


class TestCaptures:
    """Tests for capture mechanics."""

    def test_count_liberties_single_piece_center(self):
        """Test liberty count for single piece in center."""
        board = Board(9)
        board.place_piece(4, 4, 1)

        group = board._find_group(4, 4)
        liberties = board._count_liberties(group)
        assert liberties == 4  # Up, down, left, right

    def test_count_liberties_single_piece_corner(self):
        """Test liberty count for single piece in corner."""
        board = Board(9)
        board.place_piece(0, 0, 1)

        group = board._find_group(0, 0)
        liberties = board._count_liberties(group)
        assert liberties == 2  # Right and down only

    def test_count_liberties_group(self):
        """Test liberty count for a multi-piece group."""
        board = Board(9)
        # Horizontal line of 3 pieces
        board.place_piece(4, 3, 1)
        board.place_piece(4, 4, 1)
        board.place_piece(4, 5, 1)

        group = board._find_group(4, 4)
        liberties = board._count_liberties(group)
        # Liberties: 2 on top, 2 on bottom, 1 left, 1 right = 8 total
        assert liberties == 8

    def test_count_liberties_zero(self):
        """Test liberty count when completely surrounded."""
        board = Board(9)
        # Place a piece
        board.place_piece(4, 4, 1)

        # Surround it with opponent pieces
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)
        board.place_piece(4, 5, 2)

        group = board._find_group(4, 4)
        liberties = board._count_liberties(group)
        assert liberties == 0

    def test_capture_single_piece(self):
        """Test capturing a single piece."""
        board = Board(9)
        # Place player 1 piece
        board.place_piece(4, 4, 1)

        # Surround it with player 2 pieces (leaving one liberty)
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)

        # Close the last liberty - should capture
        captured = board.place_piece(4, 5, 2)

        assert len(captured) == 1
        assert (4, 4) in captured
        assert board.grid[4][4] is None  # Piece removed
        assert board.get_captured_count(2) == 1  # Player 2 captured 1 piece

    def test_capture_horizontal_group(self):
        """Test capturing a horizontal group."""
        board = Board(9)
        # Create horizontal group of 3 pieces for player 1
        board.place_piece(4, 3, 1)
        board.place_piece(4, 4, 1)
        board.place_piece(4, 5, 1)

        # Surround from top and bottom
        for col in [3, 4, 5]:
            board.place_piece(3, col, 2)
            board.place_piece(5, col, 2)

        # Close one end
        board.place_piece(4, 2, 2)

        # Close the last liberty
        captured = board.place_piece(4, 6, 2)

        assert len(captured) == 3
        assert (4, 3) in captured
        assert (4, 4) in captured
        assert (4, 5) in captured
        assert board.get_captured_count(2) == 3

    def test_capture_multiple_groups_simultaneously(self):
        """Test capturing multiple separate groups in one move."""
        board = Board(9)

        # Create two separate player 1 pieces with one liberty each
        # First piece at (3, 4)
        board.place_piece(3, 4, 1)
        board.place_piece(2, 4, 2)
        board.place_piece(3, 3, 2)
        board.place_piece(3, 5, 2)

        # Second piece at (5, 4)
        board.place_piece(5, 4, 1)
        board.place_piece(6, 4, 2)
        board.place_piece(5, 3, 2)
        board.place_piece(5, 5, 2)

        # Place piece that removes last liberty from both
        captured = board.place_piece(4, 4, 2)

        assert len(captured) == 2
        assert (3, 4) in captured
        assert (5, 4) in captured

    def test_no_capture_has_liberty(self):
        """Test that group with liberties is not captured."""
        board = Board(9)
        board.place_piece(4, 4, 1)

        # Surround partially
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)
        # Don't place at (4, 5), leaving one liberty

        group = board._find_group(4, 4)
        liberties = board._count_liberties(group)
        assert liberties == 1
        assert board.grid[4][4] == 1  # Still there

    def test_captured_count_tracking(self):
        """Test that capture counts are tracked correctly."""
        board = Board(9)

        # Player 1 captures a player 2 piece
        board.place_piece(4, 4, 2)
        board.place_piece(3, 4, 1)
        board.place_piece(5, 4, 1)
        board.place_piece(4, 3, 1)
        board.place_piece(4, 5, 1)

        assert board.get_captured_count(1) == 1
        assert board.get_captured_count(2) == 0


class TestWinChecker:
    """Tests for win condition checking."""

    def test_win_horizontal(self):
        """Test horizontal win with exactly 5 pieces."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces horizontally
        for col in range(5):
            board.place_piece(6, col, 1)

        winning_line = checker.check_win(board.grid, 6, 4, 1)
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_win_vertical(self):
        """Test vertical win."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces vertically
        for row in range(5):
            board.place_piece(row, 6, 2)

        winning_line = checker.check_win(board.grid, 4, 6, 2)
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_win_diagonal_down_right(self):
        """Test diagonal win (top-left to bottom-right)."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces diagonally
        for i in range(5):
            board.place_piece(i, i, 1)

        winning_line = checker.check_win(board.grid, 4, 4, 1)
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_win_diagonal_down_left(self):
        """Test anti-diagonal win (top-right to bottom-left)."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces anti-diagonally
        for i in range(5):
            board.place_piece(i, 4 - i, 2)

        winning_line = checker.check_win(board.grid, 4, 0, 2)
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_win_six_in_row(self):
        """Test that 6 or more in a row counts as a win."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 6 pieces horizontally
        for col in range(6):
            board.place_piece(6, col, 1)

        winning_line = checker.check_win(board.grid, 6, 5, 1)
        assert winning_line is not None
        assert len(winning_line) == 6

    def test_no_win_four_in_row(self):
        """Test that 4 in a row doesn't win."""
        board = Board(13)
        checker = WinChecker(13)

        # Place only 4 pieces
        for col in range(4):
            board.place_piece(6, col, 1)

        winning_line = checker.check_win(board.grid, 6, 3, 1)
        assert winning_line is None

    def test_no_win_interrupted(self):
        """Test that interrupted line doesn't win."""
        board = Board(13)
        checker = WinChecker(13)

        # Place pieces with a gap: 1-1-1-2-1-1
        board.place_piece(6, 0, 1)
        board.place_piece(6, 1, 1)
        board.place_piece(6, 2, 1)
        board.place_piece(6, 3, 2)  # Opponent piece
        board.place_piece(6, 4, 1)
        board.place_piece(6, 5, 1)

        winning_line = checker.check_win(board.grid, 6, 5, 1)
        assert winning_line is None or len(winning_line) < 5

    def test_win_at_edge(self):
        """Test win touching board boundary."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces at the edge
        for col in range(5):
            board.place_piece(0, col, 1)

        winning_line = checker.check_win(board.grid, 0, 4, 1)
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_win_returns_correct_line(self):
        """Test that winning line returns correct positions."""
        board = Board(13)
        checker = WinChecker(13)

        # Place 5 pieces horizontally starting at (5, 3)
        for col in range(3, 8):
            board.place_piece(5, col, 1)

        winning_line = checker.check_win(board.grid, 5, 6, 1)
        assert winning_line is not None
        assert len(winning_line) == 5
        assert all((5, col) in winning_line for col in range(3, 8))


class TestValidator:
    """Tests for move validation."""

    def test_validate_board_size_valid(self):
        """Test that valid board sizes pass validation."""
        for size in [5, 10, 13, 19, 25]:
            is_valid, error = MoveValidator.validate_board_size(size)
            assert is_valid is True
            assert error is None

    def test_validate_board_size_too_small(self):
        """Test that board sizes < 5 are rejected."""
        is_valid, error = MoveValidator.validate_board_size(4)
        assert is_valid is False
        assert "at least 5" in error

    def test_validate_board_size_too_large(self):
        """Test that board sizes > 25 are rejected."""
        is_valid, error = MoveValidator.validate_board_size(26)
        assert is_valid is False
        assert "cannot exceed 25" in error

    def test_is_valid_position_success(self):
        """Test valid position check."""
        board = Board(9)
        is_valid, error = MoveValidator.is_valid_position(board, 4, 4)
        assert is_valid is True
        assert error is None

    def test_is_valid_position_out_of_bounds(self):
        """Test rejection of out-of-bounds positions."""
        board = Board(9)
        is_valid, error = MoveValidator.is_valid_position(board, 9, 9)
        assert is_valid is False
        assert "outside board bounds" in error

    def test_is_valid_position_occupied(self):
        """Test rejection of occupied positions."""
        board = Board(9)
        board.place_piece(4, 4, 1)

        is_valid, error = MoveValidator.is_valid_position(board, 4, 4)
        assert is_valid is False
        assert "already occupied" in error

    def test_would_be_suicide_yes(self):
        """Test detection of suicide move."""
        board = Board(9)
        # Place a piece that will be surrounded
        board.place_piece(4, 4, 1)

        # Surround it with opponent pieces
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)
        board.place_piece(4, 5, 2)

        # Check if placing at (4,4) would be suicide (it already is captured)
        is_suicide = MoveValidator.would_be_suicide(board, 4, 4, 1, [])
        assert is_suicide is True

    def test_would_be_suicide_no(self):
        """Test that move with liberties is not suicide."""
        board = Board(9)
        board.place_piece(4, 4, 1)

        # Partially surround
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        # Leave (4,3) and (4,5) empty

        is_suicide = MoveValidator.would_be_suicide(board, 4, 4, 1, [])
        assert is_suicide is False


class TestSuicideRule:
    """Tests for suicide rule integration."""

    def test_suicide_not_allowed_pure(self):
        """Test that pure suicide (no captures, no win) can be detected."""
        board = Board(9)

        # Create a situation where placing at (4,4) would be suicide
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)
        board.place_piece(4, 5, 2)

        # Place piece at (4,4)
        board.place_piece(4, 4, 1)

        # Check if it's suicide
        is_suicide = MoveValidator.would_be_suicide(board, 4, 4, 1, [])
        assert is_suicide is True

    def test_suicide_allowed_with_capture(self):
        """Test that suicide is allowed when it captures opponent pieces."""
        board = Board(9)

        # Create a player 2 piece with one liberty
        board.place_piece(3, 4, 2)
        board.place_piece(2, 4, 1)
        board.place_piece(3, 3, 1)
        board.place_piece(3, 5, 1)

        # Also surround position (4,4) except for (3,4)
        board.place_piece(5, 4, 1)
        board.place_piece(4, 3, 1)
        board.place_piece(4, 5, 1)

        # Placing at (4,4) captures (3,4) even though (4,4) might look surrounded
        captured = board.place_piece(4, 4, 1)

        # Should capture the opponent piece
        assert len(captured) == 1
        assert (3, 4) in captured

        # Not suicide because we captured
        is_suicide = MoveValidator.would_be_suicide(board, 4, 4, 1, captured)
        assert is_suicide is False

    def test_suicide_allowed_with_win(self):
        """Test that suicide is allowed when it creates a winning line."""
        board = Board(13)
        checker = WinChecker(13)

        # Create a line of 4 pieces
        for col in range(4):
            board.place_piece(6, col, 1)

        # Surround position (6, 4) on three sides
        board.place_piece(5, 4, 2)
        board.place_piece(7, 4, 2)
        board.place_piece(6, 5, 2)
        # (6, 3) connects to the existing line

        # Place the 5th piece - completes the win even if surrounded
        captured = board.place_piece(6, 4, 1)
        winning_line = checker.check_win(board.grid, 6, 4, 1)

        # Should win
        assert winning_line is not None
        assert len(winning_line) >= 5


class TestKoRule:
    """Tests for Ko rule implementation."""

    def test_ko_rule_simple_recapture(self):
        """Test that Ko rule prevents immediate recapture."""
        board = Board(9)

        # Create a situation where a single stone can be captured
        # Player 1 stones surrounding a player 2 stone
        board.place_piece(4, 4, 2)  # Player 2 stone
        board.place_piece(3, 4, 1)  # Surround it
        board.place_piece(5, 4, 1)
        board.place_piece(4, 3, 1)

        # Player 1 captures the player 2 stone at (4,4)
        captured = board.place_piece(4, 5, 1)
        assert len(captured) == 1
        assert (4, 4) in captured

        # Ko point should now be set to (4,4)
        assert board.ko_point == (4, 4)

        # Player 2 should NOT be able to immediately recapture at (4,4)
        with pytest.raises(ValueError, match="Ko rule"):
            board.place_piece(4, 4, 2)

    def test_ko_rule_cleared_after_other_move(self):
        """Test that Ko point is cleared after any other move."""
        board = Board(9)

        # Create and execute a capture
        board.place_piece(4, 4, 2)
        board.place_piece(3, 4, 1)
        board.place_piece(5, 4, 1)
        board.place_piece(4, 3, 1)
        captured = board.place_piece(4, 5, 1)

        assert board.ko_point == (4, 4)

        # Player 2 plays elsewhere
        board.place_piece(0, 0, 2)

        # Ko point should be cleared (since this wasn't a single-stone capture)
        assert board.ko_point is None

        # Now player 1 can play at (4,4) if they want
        # (assuming it's valid - it actually is since player 2's move cleared the ko)
        # But let's just verify the ko point is cleared
        is_valid, _ = MoveValidator.is_valid_position(board, 4, 4)
        assert is_valid is True

    def test_ko_rule_multiple_captures_no_ko(self):
        """Test that capturing multiple stones doesn't create a Ko point."""
        board = Board(9)

        # Create two adjacent player 2 stones
        board.place_piece(4, 4, 2)
        board.place_piece(4, 5, 2)

        # Surround them
        board.place_piece(3, 4, 1)
        board.place_piece(3, 5, 1)
        board.place_piece(5, 4, 1)
        board.place_piece(5, 5, 1)
        board.place_piece(4, 3, 1)

        # Capture both stones
        captured = board.place_piece(4, 6, 1)
        assert len(captured) == 2

        # Ko point should NOT be set (multiple captures)
        assert board.ko_point is None

    def test_ko_rule_no_capture_no_ko(self):
        """Test that moves without capture don't create Ko point."""
        board = Board(9)

        # Just place some pieces
        board.place_piece(4, 4, 1)
        assert board.ko_point is None

        board.place_piece(5, 5, 2)
        assert board.ko_point is None

    def test_ko_rule_validator_check(self):
        """Test that validator properly checks Ko rule."""
        board = Board(9)

        # Create a capture situation
        board.place_piece(4, 4, 2)
        board.place_piece(3, 4, 1)
        board.place_piece(5, 4, 1)
        board.place_piece(4, 3, 1)
        board.place_piece(4, 5, 1)  # Captures (4,4)

        # Validator should reject the ko point
        is_valid, error = MoveValidator.is_valid_position(board, 4, 4)
        assert is_valid is False
        assert "Ko rule" in error


class TestGameFlow:
    """Tests for full game simulation."""

    def test_simple_horizontal_win(self):
        """Test a simple game ending in horizontal win."""
        board = Board(9)
        checker = WinChecker(9)

        # Players alternate placing pieces
        moves = [
            (4, 0, 1), (3, 0, 2),
            (4, 1, 1), (3, 1, 2),
            (4, 2, 1), (3, 2, 2),
            (4, 3, 1), (3, 3, 2),
            (4, 4, 1),  # Player 1 wins
        ]

        winning_line = None
        for row, col, player in moves:
            board.place_piece(row, col, player)
            winning_line = checker.check_win(board.grid, row, col, player)
            if winning_line:
                break

        assert winning_line is not None
        assert len(winning_line) == 5

    def test_simple_vertical_win(self):
        """Test a simple game ending in vertical win."""
        board = Board(9)
        checker = WinChecker(9)

        # Players alternate
        moves = [
            (0, 4, 1), (0, 3, 2),
            (1, 4, 1), (1, 3, 2),
            (2, 4, 1), (2, 3, 2),
            (3, 4, 1), (3, 3, 2),
            (4, 4, 1),  # Player 1 wins vertically
        ]

        winning_line = None
        for row, col, player in moves:
            board.place_piece(row, col, player)
            winning_line = checker.check_win(board.grid, row, col, player)
            if winning_line:
                break

        assert winning_line is not None

    def test_game_with_captures(self):
        """Test a game where captures occur."""
        board = Board(9)

        # Place and capture a piece
        board.place_piece(4, 4, 1)
        board.place_piece(3, 4, 2)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 3, 2)
        captured = board.place_piece(4, 5, 2)

        assert len(captured) == 1
        assert board.get_captured_count(2) == 1

    def test_win_after_capture(self):
        """Test winning on the same move as a capture."""
        board = Board(13)
        checker = WinChecker(13)

        # Create 4 in a row
        positions = [(6, 0), (6, 1), (6, 2), (6, 3)]
        for row, col in positions:
            board.place_piece(row, col, 1)

        # Create a capturable opponent group next to position (6, 4)
        board.place_piece(5, 4, 2)
        board.place_piece(4, 4, 1)
        board.place_piece(5, 3, 1)
        board.place_piece(5, 5, 1)
        captured = board.place_piece(6, 4, 1)  # Captures (5,4) and completes line

        winning_line = checker.check_win(board.grid, 6, 4, 1)

        # Should have captured the opponent piece
        assert len(captured) == 1
        assert (5, 4) in captured
        # And should have won with 5 in a row
        assert winning_line is not None
        assert len(winning_line) == 5

    def test_different_board_sizes(self):
        """Test games on different board sizes."""
        for size in [9, 13, 19]:
            board = Board(size)
            checker = WinChecker(size)

            # Place 5 in a row diagonally
            for i in range(5):
                board.place_piece(i, i, 1)

            winning_line = checker.check_win(board.grid, 4, 4, 1)
            assert winning_line is not None
