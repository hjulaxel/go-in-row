/**
 * /game/:id — play, spectate or review a game. Keyed by id so that moving to
 * another game (e.g. a rematch) starts from a clean slate.
 */
import { useParams } from 'react-router-dom';
import { GameScreen } from '../features/game/GameScreen';

export default function Game() {
  const { id = '' } = useParams();
  return <GameScreen key={id} gameId={id} />;
}
