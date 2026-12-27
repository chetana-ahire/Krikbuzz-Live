
import asyncio
import json
import websockets

# Krikbuzz Live WebSocket URL
MATCH_ID = 1
LAST_SEQUENCE = 0

async def test_websocket():
    uri = f"wss://krikbuzz-live-uo8m.onrender.com/ws?matchId={MATCH_ID}&since={LAST_SEQUENCE}"

    print("Connecting to Krikbuzz Live...")

    try:
        async with websockets.connect(uri) as websocket:

            print("================================")
            print(" WebSocket Connected Successfully!")
            print(" Waiting for live cricket updates...")
            print("================================")

            while True:
                message = await websocket.recv()
                data = json.loads(message)

                print("\n---------- LIVE UPDATE ----------")
                print(json.dumps(data, indent=4))
                print("--------------------------------")

    except websockets.exceptions.ConnectionClosed:
        print("WebSocket connection closed.")

    except Exception as error:
        print("Connection Error:", error)


if __name__ == "__main__":
    asyncio.run(test_websocket())
