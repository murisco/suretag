// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title SureTagRegistry
/// @notice Product warranty registry whose claim decision is evaluated by a TapeOut circuit on X Layer.
/// @dev The evidence digest is a fingerprint only; it does not establish the truth of off-chain evidence.
interface ITapeOutProcessor {
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);
}

contract SureTagRegistry {
    address public constant TAPEOUT_PROCESSOR = 0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF;
    uint256 public constant TAPEOUT_CIRCUIT_ID = 1; // Cerebr AND Neuron: 2 inputs -> 1 output

    struct Warranty {
        address seller;
        address owner;
        uint64 purchasedAt;
        uint64 expiresAt;
        bytes32 metadataHash;
        bool exists;
    }

    struct Claim {
        address claimant;
        bytes32 evidenceHash;
        uint64 submittedAt;
        bool approved;
        uint8 inputMask; // bit 0 = record exists; bit 1 = warranty active
        bytes circuitOutput;
        bool circuitHealthy;
    }

    mapping(bytes32 => Warranty) private warranties;
    mapping(bytes32 => Claim[]) private claims;

    event WarrantyRegistered(
        bytes32 indexed productId,
        address indexed seller,
        address indexed owner,
        uint64 purchasedAt,
        uint64 expiresAt,
        bytes32 metadataHash
    );
    event ClaimSubmitted(
        bytes32 indexed productId,
        address indexed claimant,
        bytes32 evidenceHash,
        bool approved,
        uint8 inputMask,
        bytes circuitOutput,
        bool circuitHealthy,
        uint64 submittedAt
    );

    error InvalidProductId();
    error InvalidOwner();
    error InvalidDates();
    error AlreadyRegistered();
    error WarrantyNotFound();
    error NotProductOwner();
    error EmptyEvidenceDigest();

    function registerWarranty(
        bytes32 productId,
        address owner,
        uint64 purchasedAt,
        uint64 expiresAt,
        bytes32 metadataHash
    ) external {
        if (productId == bytes32(0)) revert InvalidProductId();
        if (owner == address(0)) revert InvalidOwner();
        if (warranties[productId].exists) revert AlreadyRegistered();
        if (purchasedAt == 0 || purchasedAt > block.timestamp || expiresAt <= purchasedAt) revert InvalidDates();

        warranties[productId] = Warranty({
            seller: msg.sender,
            owner: owner,
            purchasedAt: purchasedAt,
            expiresAt: expiresAt,
            metadataHash: metadataHash,
            exists: true
        });

        emit WarrantyRegistered(productId, msg.sender, owner, purchasedAt, expiresAt, metadataHash);
    }

    function getWarranty(bytes32 productId) external view returns (Warranty memory) {
        return warranties[productId];
    }

    function previewClaim(bytes32 productId)
        external
        view
        returns (
            bool recordExists,
            bool active,
            uint8 inputMask,
            bytes memory circuitOutput,
            bool approved,
            bool circuitHealthy
        )
    {
        Warranty storage warranty = warranties[productId];
        recordExists = warranty.exists;
        active = recordExists && block.timestamp <= warranty.expiresAt;
        (inputMask, circuitOutput, approved, circuitHealthy) = _evaluate(recordExists, active);
    }

    function submitClaim(bytes32 productId, bytes32 evidenceHash) external returns (bool approved) {
        Warranty storage warranty = warranties[productId];
        if (!warranty.exists) revert WarrantyNotFound();
        if (warranty.owner != msg.sender) revert NotProductOwner();
        if (evidenceHash == bytes32(0)) revert EmptyEvidenceDigest();

        bool active = block.timestamp <= warranty.expiresAt;
        (uint8 inputMask, bytes memory circuitOutput, bool decision, bool healthy) = _evaluate(true, active);
        claims[productId].push(Claim({
            claimant: msg.sender,
            evidenceHash: evidenceHash,
            submittedAt: uint64(block.timestamp),
            approved: decision && healthy,
            inputMask: inputMask,
            circuitOutput: circuitOutput,
            circuitHealthy: healthy
        }));

        emit ClaimSubmitted(
            productId,
            msg.sender,
            evidenceHash,
            decision && healthy,
            inputMask,
            circuitOutput,
            healthy,
            uint64(block.timestamp)
        );
        return decision && healthy;
    }

    function getClaimCount(bytes32 productId) external view returns (uint256) {
        return claims[productId].length;
    }

    function getClaim(bytes32 productId, uint256 index) external view returns (Claim memory) {
        return claims[productId][index];
    }

    function _evaluate(bool recordExists, bool active)
        internal
        view
        returns (uint8 inputMask, bytes memory output, bool approved, bool healthy)
    {
        inputMask = (recordExists ? 1 : 0) | (active ? 2 : 0);
        bytes memory packedInputs = abi.encodePacked(bytes1(inputMask));
        try ITapeOutProcessor(TAPEOUT_PROCESSOR).eval(TAPEOUT_CIRCUIT_ID, packedInputs) returns (bytes memory result) {
            output = result;
            if (result.length != 1) return (inputMask, result, false, false);
            bytes1 bit = result[0];
            if (bit != 0x00 && bit != 0x01) return (inputMask, result, false, false);
            healthy = true;
            approved = bit == 0x01;
        } catch {
            return (inputMask, bytes(""), false, false);
        }
    }
}
