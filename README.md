<p align="center">
  <a href="https://vtptech.dev"><img src="https://vtptech.dev/VTP-logo-square.png" alt="VTP Tech Inc." height="72"></a>
</p>

<p align="center"><strong>VTP Tech Inc.</strong></p>

# CQRS/ES in <img src="https://raw.githubusercontent.com/anomalyco/blood/HEAD/docs/assets/blood.svg" alt="Blood" height="28">: Order Cancellation

This is a small code example of cancelling an order with CQRS and event sourcing in [Blood](https://blood-lang.org). It comes with an interactive web diagram that steps through the code as it runs.

**[Try the Live Diagram](https://vtptechnologies.github.io/cqrs-in-blood-code-samples/diagram/web/)**

[![The diagram stepping through a pending order being cancelled](diagram/cancel-order-loop.gif)](https://vtptechnologies.github.io/cqrs-in-blood-code-samples/diagram/web/)

The diagram has two views:

- **Command View** follows a `CancelOrder` command to its handler. The handler replays the order's past events to rebuild its current state, decides whether the order can be cancelled, and appends the new event to the event store.
- **Read Model View** follows the events from the event store to the projector, which updates the order summary that a customer would see.

You can pick a pending, paid, or shipped order. Pending and paid orders are cancelled, and the shipped order is refused. Each step highlights the Blood code behind it.

## Code Organization

The `orders` package is an example of how to organize CQRS code in Blood, with one folder per concept:

```text
orders/
  commands/          What a caller asks for
  events/            What happened to an order
  aggregate/         An order's state, rebuilt by replaying its events
  command_handlers/  Decides whether to cancel, then appends the event
  read_models/       The order summary that a customer would see
  projections/       Updates the order summary from each event
  store/             The event store service and its in-memory version
  tests/             Tests for cancelling, the event store, and the order summary
```

The `diagram` package holds everything that exists only for the web page. It depends on `orders`, and `orders` knows nothing about it.

## In-Memory Event Store

This example keeps its events in memory, so there is no database to set up, and reloading the page starts over. The command handler reaches the store only through the `EventStore` service in `orders/store/event_store.blood`. The in-memory version is in `orders/store/memory.blood`, and a version backed by a database could replace it without changing the handler.

## Build and Run

To run this locally, you need [Blood](https://blood-lang.org), any local web server, and `wasm-ld`, the WebAssembly linker that comes with LLVM's LLD (the `lld` package on most Linux distributions). `workspace.blood` pins the project to Blood 0.0.28.

Run these commands from the project root. The first runs the tests, the second builds the WebAssembly file that the page loads, and the third serves the project, using Python's built-in web server as an example:

```sh
blood test orders
blood build diagram --target wasm32-unknown-unknown --emit cdylib -o diagram/web/orders.wasm
python3 -m http.server 8000
```

Then open [http://localhost:8000/diagram/web/](http://localhost:8000/diagram/web/). Start the server from the project root, because the page also reads the source files in `orders/` to show the code.
