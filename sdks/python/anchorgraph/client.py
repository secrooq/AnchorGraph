"""Zero-dependency MIT-licensed Python client for AnchorGraph versioned graph memory."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Dict, Optional, Tuple


class AnchorGraphClient:
    """Thin HTTP client for AnchorGraph REST & MCP versioned memory servers.

    Authentication uses a server-verified `Authorization: Bearer <token>` header.
    Identity is derived strictly from the Bearer token on the server.
    """

    def __init__(
        self,
        api_token: str,
        base_url: str = "http://localhost:3000",
        project_id: str = "proj_default",
        default_agent_name: str = "Python SDK",
        timeout: int = 30,
    ) -> None:
        if not api_token or not api_token.strip():
            raise ValueError("AnchorGraphClient requires a non-empty api_token (Bearer token).")
        self.base_url = base_url.rstrip("/")
        self.project_id = project_id
        self.api_token = api_token.strip()
        self.default_agent_name = default_agent_name
        self.timeout = timeout

    def _request(
        self, path: str, method: str = "GET", payload: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_token}",
        }

        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(url, data=data, headers=headers, method=method)

        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore")
            raise RuntimeError(f"AnchorGraph HTTP {exc.code}: {err_body}") from exc

    def assemble_context(
        self,
        query: str,
        user_id: Optional[str] = None,
        audit_reason: Optional[str] = None,
        include_shared: bool = True,
        include_superseded: bool = False,
        token_budget: int = 800,
        synthesize: bool = False,
    ) -> Dict[str, Any]:
        """Assemble a token-budgeted context packet (FTS5 BM25 + 128-dim trigram hash + 1-hop graph)."""
        pid = urllib.parse.quote(self.project_id, safe="")
        payload: Dict[str, Any] = {
            "query": query,
            "includeShared": include_shared,
            "includeSuperseded": include_superseded,
            "tokenBudget": token_budget,
            "synthesize": synthesize,
        }
        if user_id:
            payload["userId"] = user_id
        if audit_reason:
            payload["auditReason"] = audit_reason
        return self._request(f"/api/projects/{pid}/assemble", method="POST", payload=payload)

    def preview_remember(
        self,
        command_or_prompt: str,
        raw_output: str,
        user_id: Optional[str] = None,
        agent_name: Optional[str] = None,
        session_id: Optional[str] = None,
        kind: str = "agent_result",
        skip_ai: bool = False,
    ) -> Dict[str, Any]:
        """Preview proposed graph nodes, edges, and supersedes before committing."""
        pid = urllib.parse.quote(self.project_id, safe="")
        body: Dict[str, Any] = {
            "agentName": agent_name or self.default_agent_name,
            "kind": kind,
            "commandOrPrompt": command_or_prompt,
            "rawOutput": raw_output,
            "skipAi": skip_ai,
        }
        if user_id:
            body["userId"] = user_id
        if session_id:
            body["sessionId"] = session_id
        return self._request(f"/api/projects/{pid}/interactions/preview", method="POST", payload=body)

    def remember(
        self,
        command_or_prompt: str,
        raw_output: str,
        user_id: Optional[str] = None,
        agent_name: Optional[str] = None,
        session_id: Optional[str] = None,
        kind: str = "agent_result",
        skip_ai: bool = False,
    ) -> Dict[str, Any]:
        """Compile a confirmed interaction into versioned graph nodes and supersede stale facts."""
        pid = urllib.parse.quote(self.project_id, safe="")
        body: Dict[str, Any] = {
            "agentName": agent_name or self.default_agent_name,
            "kind": kind,
            "commandOrPrompt": command_or_prompt,
            "rawOutput": raw_output,
            "skipAi": skip_ai,
        }
        if user_id:
            body["userId"] = user_id
        if session_id:
            body["sessionId"] = session_id
        return self._request(f"/api/projects/{pid}/interactions", method="POST", payload=body)

    def get_onboarding_brief(
        self,
        target_agent: Optional[str] = None,
        user_id: Optional[str] = None,
        focus_area: str = "",
        include_shared: bool = True,
    ) -> Dict[str, Any]:
        """Generate a compact current-facts-only handoff brief for an incoming agent."""
        pid = urllib.parse.quote(self.project_id, safe="")
        payload: Dict[str, Any] = {
            "targetAgent": target_agent or self.default_agent_name,
            "includeShared": include_shared,
            "focusArea": focus_area,
        }
        if user_id:
            payload["userId"] = user_id
        return self._request(f"/api/projects/{pid}/brief", method="POST", payload=payload)

    def add_node(
        self,
        node_type: str,
        label: str,
        summary: str,
        details: str = "",
        file_path: Optional[str] = None,
        user_id: Optional[str] = None,
        pinned: bool = False,
    ) -> Dict[str, Any]:
        """Directly create an identity-scoped node in the knowledge graph."""
        pid = urllib.parse.quote(self.project_id, safe="")
        payload: Dict[str, Any] = {
            "type": node_type,
            "label": label,
            "summary": summary,
            "details": details,
            "filePath": file_path,
            "agentSource": self.default_agent_name,
            "pinned": pinned,
        }
        if user_id:
            payload["userId"] = user_id
        return self._request(f"/api/projects/{pid}/nodes", method="POST", payload=payload)

    def supersede_memory(self, old_node_id: str, new_node_id: str, reason: str) -> Dict[str, Any]:
        """Mark an outdated memory node superseded by a newer current node (audited)."""
        pid = urllib.parse.quote(self.project_id, safe="")
        nid = urllib.parse.quote(old_node_id, safe="")
        return self._request(
            f"/api/projects/{pid}/nodes/{nid}/supersede",
            method="POST",
            payload={"newNodeId": new_node_id, "reason": reason},
        )

    def delete_identity_data(self, user_id: str, reason: str = "SDK erasure request") -> Dict[str, Any]:
        """Hard-delete all memories and interactions belonging to an identity (GDPR erasure)."""
        pid = urllib.parse.quote(self.project_id, safe="")
        uid = urllib.parse.quote(user_id, safe="")
        return self._request(
            f"/api/projects/{pid}/identities/{uid}",
            method="DELETE",
            payload={"reason": reason},
        )


def create_langgraph_nodes(
    client: AnchorGraphClient,
    token_budget: int = 800,
) -> Tuple[Callable[[Dict[str, Any]], Dict[str, Any]], Callable[[Dict[str, Any]], Dict[str, Any]]]:
    """Community helper returning (load_memory_node, save_memory_node) for a StateGraph."""

    def load_memory_node(state: Dict[str, Any]) -> Dict[str, Any]:
        res = client.assemble_context(
            query=str(state.get("task", "")),
            token_budget=token_budget,
        )
        return {
            "memory_packet": res.get("promptPacket", ""),
            "token_metrics": res.get("metrics", {}),
        }

    def save_memory_node(state: Dict[str, Any]) -> Dict[str, Any]:
        client.remember(
            command_or_prompt=str(state.get("task", "")),
            raw_output=str(state.get("final_output", "")),
            agent_name="Custom Python Agent",
        )
        return state

    return load_memory_node, save_memory_node


def mcp_streamable_http_params(
    base_url: str,
    project_id: str,
    api_token: str,
    client_name: str = "python-sdk",
) -> Dict[str, Any]:
    """Build Bearer-authenticated streamable-http MCP server params (never uses X-AnchorGraph-User)."""
    if not api_token or not api_token.strip():
        raise ValueError("api_token is required for MCP connections.")
    pid = urllib.parse.quote(project_id, safe="")
    return {
        "url": f"{base_url.rstrip('/')}/mcp?projectId={pid}",
        "transport": "streamable-http",
        "headers": {
            "Authorization": f"Bearer {api_token.strip()}",
            "X-MCP-Client": client_name,
        },
    }
