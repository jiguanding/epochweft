// SPDX-License-Identifier: Apache-2.0
import io.naryo.application.node.dispatch.Dispatcher;
import io.naryo.application.node.interactor.block.BlockInteractor;
import io.naryo.application.node.interactor.block.dto.TransactionReceipt;
import io.naryo.application.node.trigger.Trigger;
import io.naryo.application.node.trigger.disposable.block.ContractEventConfirmationDisposableTrigger;
import io.naryo.domain.common.NonNegativeBlockNumber;
import io.naryo.domain.common.event.ContractEventStatus;
import io.naryo.domain.common.event.EventName;
import io.naryo.domain.event.Event;
import io.naryo.domain.event.block.BlockEvent;
import io.naryo.domain.event.contract.ContractEvent;
import java.lang.reflect.Proxy;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.List;
import java.util.Scanner;
import java.util.Set;
import java.util.UUID;

public final class TriggerProbe {
    private static final UUID NODE = new UUID(0, 1);
    private static final NonNegativeBlockNumber ONE = new NonNegativeBlockNumber(BigInteger.ONE);
    private static final BigInteger ZERO = BigInteger.ZERO;

    // Everything but the trigger itself is synchronous. No node, dispatcher
    // implementation or subscriber is running. Snapshot the mutable status now.
    private static final class Recorder implements Dispatcher {
        final String scenario;
        int height;
        int sent;
        Recorder(String scenario) { this.scenario = scenario; }

        public void dispatch(Event<?> value) {
            var event = (ContractEvent) value;
            sent++;
            System.out.println(String.join("\t", scenario, Integer.toString(height),
                    event.getStatus().name(), event.getTransactionHash(), event.getLogIndex().toString(),
                    event.getBlockHash(), event.getKey()));
        }

        public void addTrigger(Trigger<?> trigger) { throw new AssertionError(); }
        public void removeTrigger(Trigger<?> trigger) { throw new AssertionError(); }
    }

    // Only getTransactionReceipt is used by the pinned trigger. Keep the
    // inclusion identity and omit fields that it never reads.
    private static BlockInteractor lookup(ContractEvent replacement, boolean missing) {
        var receipt = new TransactionReceipt(replacement.getTransactionHash(), ZERO,
                replacement.getBlockHash(), replacement.getBlockNumber(), ZERO, ZERO, null, null,
                replacement.getSender(), replacement.getContractAddress(), List.of(), "0x00", "0x1", null);
        return (BlockInteractor) Proxy.newProxyInstance(BlockInteractor.class.getClassLoader(),
                new Class<?>[]{BlockInteractor.class}, (proxy, method, args) -> {
                    if (!method.getName().equals("getTransactionReceipt") ||
                            !receipt.hash().equals(args[0])) throw new AssertionError(method);
                    return missing ? null : receipt;
                });
    }

    private static ContractEvent event(String[] f) {
        return new ContractEvent(NODE, new EventName("AsyncDepositSharesClaimed"), Set.of(),
                f[1], new BigInteger(f[2]), new BigInteger(f[3]), f[4], f[5], f[6],
                ContractEventStatus.UNCONFIRMED, new BigInteger(f[7]));
    }

    private static BlockEvent tick(int height) {
        return new BlockEvent(NODE, new NonNegativeBlockNumber(BigInteger.valueOf(height)),
                "tick-" + height, "0x00", ZERO, ZERO, BigInteger.valueOf(height), List.of());
    }

    private static void exercise(List<String[]> rows, boolean missing) {
        var out = new Recorder(missing ? "missing" : "replaced");
        var replacement = event(rows.stream().filter(r -> r[0].equals("canonical")).findFirst().orElseThrow());
        var source = lookup(replacement, missing);
        var active = new ArrayList<ContractEventConfirmationDisposableTrigger>();
        for (String[] row : rows) {
            if (missing && !row[0].equals("first")) continue;
            var trigger = new ContractEventConfirmationDisposableTrigger(event(row), ONE, ONE, ONE, out, source);
            trigger.onDispose(block -> {
                if (!active.remove(trigger)) throw new AssertionError("Unexpected dispose");
            });
            active.add(trigger);
        }
        int first = replacement.getBlockNumber().intValueExact() + 1;
        int size = active.size();
        for (int h = first; h <= first + 2; h++) {
            out.height = h;
            var block = tick(h);
            for (var trigger : List.copyOf(active)) {
                if (!trigger.supports(block)) throw new AssertionError("Unsupported block");
                trigger.trigger(block);
            }
            if (active.size() + out.sent != size) throw new AssertionError("Dispatch/dispose mismatch");
        }
        if (!active.isEmpty()) throw new AssertionError("Trigger still waiting");
    }

    public static void main(String[] args) {
        var rows = new ArrayList<String[]>();
        try (var input = new Scanner(System.in)) {
            while (input.hasNextLine()) rows.add(input.nextLine().split("\t"));
        }
        if (rows.size() != 6) throw new AssertionError("Expected six source logs");
        exercise(rows, false);
        exercise(rows, true);
    }
}
